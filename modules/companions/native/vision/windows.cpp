#define NOMINMAX
#include <windows.h>
#include <unknwn.h>
#include <mfapi.h>
#include <mfidl.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Devices.Enumeration.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Capture.h>
#include <winrt/Windows.Media.Capture.Frames.h>
#include <winrt/Windows.Media.FaceAnalysis.h>
#include <winrt/Windows.Media.MediaProperties.h>
#include <atomic>
#include <fcntl.h>
#include <io.h>
#include <memory>
#include "lease.hpp"

using namespace observation;
using namespace winrt;
using namespace Windows::Devices::Enumeration;
using namespace Windows::Graphics::Imaging;
using namespace Windows::Media::Capture;
using namespace Windows::Media::Capture::Frames;
using namespace Windows::Media::FaceAnalysis;

static int64_t nowMs() {
  LARGE_INTEGER stamp{}, rate{};
  if (!QueryPerformanceCounter(&stamp) || !QueryPerformanceFrequency(&rate) || rate.QuadPart <= 0) return -1;
  return stamp.QuadPart / rate.QuadPart * 1000 + stamp.QuadPart % rate.QuadPart * 1000 / rate.QuadPart;
}

// Missing or partial activity reports never establish that the selected device is idle.
struct Activity : implements<Activity, IMFSensorActivitiesReportCallback> {
  hstring id;
  handle ready{CreateEventW(nullptr, TRUE, FALSE, nullptr)};
  std::atomic<bool> blocked{false};
  explicit Activity(hstring device) : id(std::move(device)) {}
  bool alone(IMFSensorActivitiesReport *all) const noexcept {
    com_ptr<IMFSensorActivityReport> report;
    ULONG count = 0;
    if (!all || FAILED(all->GetActivityReportByDeviceName(id.c_str(), report.put())) || !report ||
        FAILED(report->GetProcessCount(&count))) return false;
    for (ULONG i = 0; i < count; i++) {
      com_ptr<IMFSensorProcessActivity> activity;
      ULONG pid = 0;
      BOOL streaming = FALSE;
      if (FAILED(report->GetProcessActivity(i, activity.put())) || !activity ||
          FAILED(activity->GetProcessId(&pid)) || FAILED(activity->GetStreamingState(&streaming)) ||
          (streaming && pid != GetCurrentProcessId())) return false;
    }
    return true;
  }
  HRESULT __stdcall OnActivitiesReport(IMFSensorActivitiesReport *all) noexcept override {
    if (!alone(all)) blocked = true;
    SetEvent(ready.get());
    return S_OK;
  }
};

static std::string_view analyze(SoftwareBitmap const &bitmap, Purpose purpose, observation::Region zone) {
  if (!bitmap || !FaceDetector::IsSupported()) return {};
  auto format = BitmapPixelFormat::Gray8;
  if (!FaceDetector::IsBitmapPixelFormatSupported(format)) format = BitmapPixelFormat::Nv12;
  if (!FaceDetector::IsBitmapPixelFormatSupported(format)) return {};
  auto image = SoftwareBitmap::Convert(bitmap, format);
  auto detector = FaceDetector::CreateAsync().get();
  const auto faces = detector.DetectFacesAsync(image).get();
  const auto count = faces.Size();
  observation::Region box{};
  if (count == 1 && image.PixelWidth() > 0 && image.PixelHeight() > 0) {
    const auto bounds = faces.GetAt(0).FaceBox();
    const double width = image.PixelWidth(), height = image.PixelHeight();
    box = {bounds.X / width, bounds.Y / height, (double(bounds.X) + bounds.Width) / width,
      (double(bounds.Y) + bounds.Height) / height};
  }
  image.Close();
  return faceEvidence(purpose, count, zone, box);
}

static int observe(const Selection &request, const Lease &lease, com_ptr<Activity> const &activity, DeviceAccessInformation const &access) {
  const auto allowed = [&] {return lease.live() && !activity->blocked && access.CurrentStatus() == DeviceAccessStatus::Allowed;};
  if (!activity->ready || WaitForSingleObject(activity->ready.get(), 850) != WAIT_OBJECT_0 || !allowed()) return 2;
  const auto groupId = to_hstring(request.group);
  MediaFrameSourceGroup group{nullptr};
  MediaFrameSourceInfo selected{nullptr};
  for (const auto &candidate : MediaFrameSourceGroup::FindAllAsync().get()) {
    if (candidate.Id() != groupId) continue;
    for (const auto &info : candidate.SourceInfos()) {
      if (info.SourceKind() != MediaFrameSourceKind::Color || info.MediaStreamType() != MediaStreamType::VideoPreview ||
          !info.DeviceInformation() || info.DeviceInformation().Id() != activity->id) continue;
      if (selected) return 2;
      group = candidate;
      selected = info;
    }
  }
  if (!selected || !group || !allowed()) return 2;
  if (request.purpose == Purpose::check) return 0;
  // The built-in Windows face detector has no qualifying pose output.
  if (request.purpose == Purpose::posture) return 2;
  MediaCaptureInitializationSettings settings;
  settings.SourceGroup(group);
  settings.MemoryPreference(MediaCaptureMemoryPreference::Cpu);
  settings.StreamingCaptureMode(StreamingCaptureMode::Video);
  settings.SharingMode(MediaCaptureSharingMode::SharedReadOnly);
  MediaCapture capture;
  if (!allowed()) return 2;
  capture.InitializeAsync(settings).get();
  auto source = capture.FrameSources().Lookup(selected.Id());
  if (!source || !allowed()) {capture.Close(); return 2;}
  auto reader = capture.CreateFrameReaderAsync(source).get();
  reader.AcquisitionMode(MediaFrameReaderAcquisitionMode::Realtime);
  auto ready = std::make_shared<handle>(CreateEventW(nullptr, TRUE, FALSE, nullptr));
  const auto token = reader.FrameArrived([ready](auto const &, auto const &) {SetEvent(ready->get());});
  OneFrame window{nowMs(), wallMs()};
  const bool started = *ready && allowed() && reader.StartAsync().get() == MediaFrameReaderStartStatus::Success;
  std::optional<int64_t> at;
  std::string_view hint;
  if (started && WaitForSingleObject(ready->get(), 2200) == WAIT_OBJECT_0 && allowed()) {
    auto frame = reader.TryAcquireLatestFrame();
    if (frame) {
      auto timestamp = frame.SystemRelativeTime();
      if (timestamp) at = window.take(timestamp.Value().count() / 10000, nowMs());
      if (at && frame.VideoMediaFrame() && allowed()) {
        auto pixels = frame.VideoMediaFrame().SoftwareBitmap();
        if (pixels) {
          hint = analyze(pixels, request.purpose, request.region);
          pixels.Close();
        }
      }
      frame.Close();
    }
  }
  reader.FrameArrived(token);
  if (started) reader.StopAsync().get();
  reader.Close();
  capture.Close();
  if (!allowed() || !at || hint.empty()) return 2;
  if (hint == "ambiguous") return 4;
  std::cout << *at << " " << hint << "\n";
  return 0;
}

int main(int argc, char **argv) {
  if (argc != 2) return 2;
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
  const auto request = selection(argv[1], std::cin, true);
  if (!request) return 2;
  try {
    const Lease lease(request->deadline);
    if (!lease.live()) return 3;
    init_apartment(apartment_type::multi_threaded);
    const auto id = to_hstring(request->device);
    const auto access = DeviceAccessInformation::CreateFromId(id);
    if (!access || access.CurrentStatus() != DeviceAccessStatus::Allowed) return 2;
    check_hresult(MFStartup(MF_VERSION));
    auto activity = make_self<Activity>(id);
    com_ptr<IMFSensorActivityMonitor> monitor;
    check_hresult(MFCreateSensorActivityMonitor(activity.get(), monitor.put()));
    check_hresult(monitor->Start());
    int code = 3;
    try {code = observe(*request, lease, activity, access);} catch (...) {code = 3;}
    check_hresult(monitor->Stop());
    check_hresult(monitor.as<IMFShutdown>()->Shutdown());
    monitor = nullptr;
    check_hresult(MFShutdown());
    return activity->blocked && code == 0 ? 2 : code;
  } catch (...) {return 3;}
}
