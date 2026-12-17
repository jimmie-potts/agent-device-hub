#include "observation.hpp"
#include <array>
#include <cassert>
#include <sstream>

int main() {
  using namespace observation;
  // A synthetic pixel stand-in. The analyzer sees the local buffer only once.
  std::array<unsigned char, 4> pixels{42, 7, 10, 255};
  int calls = 0;
  auto detect = [&] { ++calls; return pixels[0] == 42 ? 1u : 0u; };
  auto input = std::istringstream("sample-id\nsample-group\n");
  auto request = selection("--identity", input, true);
  assert(request && request->group == "sample-group" && request->device == "sample-id");
  assert(!selection("--unknown", input, false));
  assert(!selection("--identity", input, false));
  auto invalid = std::istringstream("sample-id\n\n");
  assert(!selection("--identity", invalid, true));
  auto extra = std::istringstream("private\nunexpected\n");
  assert(!selection("--check", extra, false));
  OneFrame frame{100, 1000};
  assert(!frame.take(99, 102));
  assert(!frame.take(101, 102));
  assert(!OneFrame(100, 1000).take(104, 102));
  assert(!OneFrame(100, 1000).take(100, 610));
  OneFrame fresh{100, 1000};
  auto sample = fresh.take(101, 106);
  assert(sample && *sample == 1001);
  assert(!fresh.take(102, 107));
  assert(faceEvidence(request->purpose, detect()) == "unknown");
  assert(calls == 1);
  assert(faceEvidence(Purpose::identity, 2) == "ambiguous");
  assert(faceEvidence(Purpose::identity, 0).empty());
  assert(faceEvidence(Purpose::posture, 1).empty());
  assert(faceEvidence(Purpose::kitchen, 1) == "visiting");
  assert(posture({.4, .55, .95}, {.6, .55, .95}, {.6, .22, .95}) == "sitting");
  assert(posture({.4, .65, .95}, {.4, .45, .95}, {.4, .25, .95}) == "standing");
  assert(posture({.4, .65, .4}, {.4, .45, .95}, {.4, .25, .95}).empty());
  assert(posture({.4, .65, .95}, {.4, .64, .95}, {.4, .25, .95}).empty());
}
