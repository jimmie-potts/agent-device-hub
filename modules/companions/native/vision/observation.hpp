#pragma once

#include <chrono>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>

namespace observation {
enum class Purpose { check, identity, posture, kitchen };
struct Selection {
  Purpose purpose;
  std::string device;
  std::string group;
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
  if (!read(request.device) || (requiresGroup && !read(request.group)) || input.peek() != EOF) return {};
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

inline std::string_view faceEvidence(Purpose purpose, unsigned faces) {
  if (faces > 1) return "ambiguous";
  if (faces == 0) return {};
  if (purpose == Purpose::identity) return "unknown";
  // A visible person alone supports only a visit. It cannot establish cooking.
  if (purpose == Purpose::kitchen) return "visiting";
  return {};
}

struct Point { double x, y, confidence; };
// Conservative side-view cues. These hints never establish seated duration.
inline std::string_view posture(Point hip, Point knee, Point ankle) {
  for (auto p : {hip, knee, ankle}) {
    if (!(p.confidence >= .8 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return {};
  }
  if (knee.y - ankle.y < .1 || std::abs(knee.x - ankle.x) > .1) return {};
  const double across = std::abs(hip.x - knee.x), down = hip.y - knee.y;
  if (down >= .12 && across <= .06) return "standing";
  if (std::abs(down) <= .06 && across >= .12) return "sitting";
  return {};
}
}
