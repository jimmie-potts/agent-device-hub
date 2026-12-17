#import <AVFoundation/AVFoundation.h>
#import <Vision/Vision.h>
#include "lease.hpp"

using namespace observation;

static int64_t hostMs(CMTime time) {
  if (!CMTIME_IS_NUMERIC(time)) return -1;
  return CMTimeConvertScale(time, 1000, kCMTimeRoundingMethod_RoundTowardZero).value;
}
static int64_t nowMs() {return hostMs(CMClockGetTime(CMClockGetHostTimeClock()));}
static bool available(AVCaptureDevice *device) {
  return device && [device hasMediaType:AVMediaTypeVideo] && ![device hasMediaType:AVMediaTypeAudio] &&
    ![device hasMediaType:AVMediaTypeMuxed] && device.connected && !device.inUseByAnotherApplication &&
    [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo] == AVAuthorizationStatusAuthorized;
}

static std::string_view analyze(CVPixelBufferRef pixels, Purpose purpose, observation::Region zone) {
  VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCVPixelBuffer:pixels options:@{}];
  if (purpose != Purpose::posture) {
    VNDetectFaceRectanglesRequest *faces = [VNDetectFaceRectanglesRequest new];
    if (![handler performRequests:@[faces] error:nullptr]) return {};
    const auto count = static_cast<unsigned>(faces.results.count);
    observation::Region box{};
    if (count == 1) {
      const auto rect = faces.results.firstObject.boundingBox;
      box = {CGRectGetMinX(rect), 1 - CGRectGetMaxY(rect), CGRectGetMaxX(rect), 1 - CGRectGetMinY(rect)};
    }
    return faceEvidence(purpose, count, zone, box);
  }
  VNDetectHumanBodyPoseRequest *pose = [VNDetectHumanBodyPoseRequest new];
  if (![handler performRequests:@[pose] error:nullptr] || pose.results.count == 0) return {};
  if (pose.results.count > 1) return "ambiguous";
  VNHumanBodyPoseObservation *body = pose.results.firstObject;
  auto joint = [body](VNHumanBodyPoseObservationJointName name) -> observation::Point {
    VNRecognizedPoint *p = [body recognizedPointForJointName:name error:nullptr];
    return p ? observation::Point{p.x, p.y, p.confidence} : observation::Point{};
  };
  const auto left = posture(zone, joint(VNHumanBodyPoseObservationJointNameLeftHip),
    joint(VNHumanBodyPoseObservationJointNameLeftKnee), joint(VNHumanBodyPoseObservationJointNameLeftAnkle));
  const auto right = posture(zone, joint(VNHumanBodyPoseObservationJointNameRightHip),
    joint(VNHumanBodyPoseObservationJointNameRightKnee), joint(VNHumanBodyPoseObservationJointNameRightAnkle));
  if (left == "ambiguous" || right == "ambiguous") return "ambiguous";
  return left == right ? left : std::string_view{};
}

// All callbacks are serialized. Never retain the buffer or ask for another sample.
@interface VideoSink : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate> {
@public
  AVCaptureDevice *selected;
  dispatch_semaphore_t ready;
  std::optional<OneFrame> frame;
  Purpose purpose;
  observation::Region zone;
  const Lease *lease;
  bool attempted;
  int64_t at;
  std::string_view hint;
}
@end

@implementation VideoSink
- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)buffer
        fromConnection:(AVCaptureConnection *)connection {
  (void)output; (void)connection;
  if (attempted) return;
  attempted = true;
  @autoreleasepool {
    const auto time = frame->take(hostMs(CMSampleBufferGetPresentationTimeStamp(buffer)), nowMs());
    auto pixels = CMSampleBufferGetImageBuffer(buffer);
    if (lease->live() && time && pixels && available(selected) && CMSampleBufferDataIsReady(buffer)) {
      at = *time;
      hint = analyze(pixels, purpose, zone);
    }
  }
  dispatch_semaphore_signal(ready);
}
@end

static int observe(const Selection &request, const Lease &lease) {
  if ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo] != AVAuthorizationStatusAuthorized) return 2;
  NSString *uid = [NSString stringWithUTF8String:request.device.c_str()];
  if (!uid) return 2;
  AVCaptureDevice *device = [AVCaptureDevice deviceWithUniqueID:uid];
  if (!available(device) || ![device.uniqueID isEqualToString:uid]) return 2;
  if (request.purpose == Purpose::check) return 0;
  if (!lease.live()) return 3;
  AVCaptureDeviceInput *input = [AVCaptureDeviceInput deviceInputWithDevice:device error:nullptr];
  AVCaptureSession *session = [AVCaptureSession new];
  if (!input || ![session canAddInput:input]) return 2;
  [session addInput:input];
  AVCaptureVideoDataOutput *output = [AVCaptureVideoDataOutput new];
  output.alwaysDiscardsLateVideoFrames = YES;
  if (![session canAddOutput:output]) return 2;
  [session addOutput:output];
  VideoSink *sink = [VideoSink new];
  sink->selected = device;
  sink->purpose = request.purpose;
  sink->zone = request.region;
  sink->lease = &lease;
  sink->ready = dispatch_semaphore_create(0);
  auto queue = dispatch_queue_create("local.bunny.visual.sample", DISPATCH_QUEUE_SERIAL);
  if (!available(device)) return 2;
  sink->frame.emplace(nowMs(), wallMs());
  [output setSampleBufferDelegate:sink queue:queue];
  if (!lease.live()) return 3;
  [session startRunning];
  const bool received = dispatch_semaphore_wait(sink->ready, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC)) == 0;
  [output setSampleBufferDelegate:nil queue:nullptr];
  [session stopRunning];
  dispatch_sync(queue, ^{});
  [session removeOutput:output];
  [session removeInput:input];
  if (session.running || !lease.live()) return 3;
  if (!received || sink->hint.empty() || !available(device)) return 2;
  if (sink->hint == "ambiguous") return 4;
  std::cout << sink->at << " " << sink->hint << "\n";
  return 0;
}

int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc != 2) return 2;
    auto request = selection(argv[1], std::cin, false);
    if (!request) return 2;
    const Lease lease(request->deadline);
    if (!lease.live()) return 3;
    @try {return observe(*request, lease);}
    @catch (...) {return 3;}
  }
}
