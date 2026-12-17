#include "lease.hpp"
#include <array>
#include <cassert>
#include <sstream>

int main(int argc, char **argv) {
  using namespace observation;
  if (argc == 2) {
    const auto selected = selection("--identity", std::cin, false);
    if (!selected) return 2;
    const Lease lease(selected->deadline);
    if (!lease.live()) return 3;
    std::cout << "ready" << std::endl;
    std::this_thread::sleep_for(std::chrono::milliseconds(std::string_view(argv[1]) == "--stall" ? 3000 : 200));
    if (!lease.live()) return 3;
    std::cout << "would-open" << std::endl;
    return 0;
  }
  // A synthetic pixel stand-in. The analyzer sees the local buffer only once.
  std::array<unsigned char, 4> pixels{42, 7, 10, 255};
  int calls = 0;
  auto detect = [&] { ++calls; return pixels[0] == 42 ? 1u : 0u; };
  auto input = std::istringstream("sample-id\nsample-group\n5000 0.1 0.1 0.6 0.9\n");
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
  const auto zone = request->region;
  const Region inside{.2, .3, .3, .4}, bystander{.7, .4, .8, .5}, partial{.5, .4, .7, .6};
  assert(faceEvidence(request->purpose, detect(), zone, inside) == "unknown");
  assert(faceEvidence(Purpose::kitchen, 1, zone, bystander) == "ambiguous");
  assert(faceEvidence(Purpose::identity, 1, zone, partial) == "ambiguous");
  assert(faceEvidence(Purpose::identity, 1, zone, {}) == "ambiguous");
  assert(calls == 1);
  assert(posture(zone, {.8, .65, .95}, {.8, .45, .95}, {.8, .25, .95}) == "ambiguous");
  assert(faceEvidence(Purpose::identity, 2, zone, inside) == "ambiguous");
  assert(faceEvidence(Purpose::identity, 0, zone, inside).empty());
  assert(faceEvidence(Purpose::posture, 1, zone, inside).empty());
  assert(faceEvidence(Purpose::kitchen, 1, zone, inside) == "visiting");
  assert(posture(zone, {.4, .55, .95}, {.6, .55, .95}, {.6, .22, .95}) == "sitting");
  assert(posture(zone, {.4, .65, .95}, {.4, .45, .95}, {.4, .25, .95}) == "standing");
  assert(posture(zone, {.4, .65, .4}, {.4, .45, .95}, {.4, .25, .95}).empty());
  assert(posture(zone, {.4, .65, .95}, {.4, .64, .95}, {.4, .25, .95}).empty());
}
