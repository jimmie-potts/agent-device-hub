#pragma once

#include <chrono>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>
#include <sstream>

namespace observation {
enum class Purpose { check, identity, posture, kitchen };
// Normalized coordinates in the original image, measured from the top left.
struct Region {
  double left, top, right, bottom;
  bool valid() const {
    return 0 <= left && left < right && right <= 1 && 0 <= top && top < bottom && bottom <= 1;
  }
  bool contains(double x, double y) const {
    return valid() && left <= x && x <= right && top <= y && y <= bottom;
  }
  bool covers(Region box) const {
    return box.valid() && contains(box.left, box.top) && contains(box.right, box.bottom);
  }
};
struct Selection {
  Purpose purpose;
  std::string device;
  std::string group;
  int64_t deadline;
  Region region;
};

inline std::optional<Selection> selection(std::string_view mode, std::istream &input, bool requiresGroup) {
  Selection request{};
  if (mode == "--check") request.purpose = Purpose::check;
  else if (mode == "--identity") request.purpose = Purpose::identity;
  else if (mode == "--posture") request.purpose = Purpose::posture;
  else if (mode == "--kitchen") request.purpose = Purpose::kitchen;
  else return {};
  const auto read = [&](std::string &id) {
    return std::getline(input, id) && !id.empty() && id.size() <= 2048 &&
      id.find('\r') == std::string::npos && id.find('\0') == std::string::npos;
  };
  std::string limits;
  if (!read(request.device) || (requiresGroup && !read(request.group)) || !read(limits)) return {};
  std::istringstream fields(limits);
  auto &r = request.region;
  if (!(fields >> request.deadline >> r.left >> r.top >> r.right >> r.bottom) || !fields.eof() ||
      request.deadline <= 0 || !r.valid()) return {};
  return request;
}

inline int64_t wallMs() {
  using namespace std::chrono;
  return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

// Compare the device presentation timestamp with the local monotonic start.
// Never sample a second frame if the first is stale or its timestamp is unusable.
class OneFrame {
  const int64_t start, wall;
  bool used = false;
public:
  OneFrame(int64_t startMs, int64_t wallAtStart) : start(startMs), wall(wallAtStart) {}
  std::optional<int64_t> take(int64_t sample, int64_t now) {
    if (used) return {};
    used = true;
    if (start < 0 || sample <= start || sample > now || now - start > 5000 || now - sample > 500) return {};
    return wall + (sample - start);
  }
};

inline std::string_view faceEvidence(Purpose purpose, unsigned faces, Region zone, Region box) {
  if (faces > 1) return "ambiguous";
  if (faces == 0) return {};
  if (!zone.covers(box)) return "ambiguous";
  if (purpose == Purpose::identity) return "unknown";
  // A visible person alone supports only a visit. It cannot establish cooking.
  if (purpose == Purpose::kitchen) return "visiting";
  return {};
}

struct Point { double x, y, confidence; };
// Conservative side-view cues. These hints never establish seated duration.
inline std::string_view posture(Region zone, Point hip, Point knee, Point ankle) {
  for (auto p : {hip, knee, ankle}) {
    if (!zone.contains(p.x, 1 - p.y)) return "ambiguous";
    if (!(p.confidence >= .8 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return {};
  }
  if (knee.y - ankle.y < .1 || std::abs(knee.x - ankle.x) > .1) return {};
  const double across = std::abs(hip.x - knee.x), down = hip.y - knee.y;
  if (down >= .12 && across <= .06) return "standing";
  if (std::abs(down) <= .06 && across >= .12) return "sitting";
  return {};
}
}
