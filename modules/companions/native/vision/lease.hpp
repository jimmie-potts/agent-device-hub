#pragma once

#include "observation.hpp"
#include <cstdlib>
#include <atomic>
#include <thread>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <poll.h>
#include <unistd.h>
#endif

namespace observation {
// No further data is expected. A broken, closed or unreadable pipe revokes the selection.
inline bool ownerPresent() {
#ifdef _WIN32
  DWORD bytes = 0;
  const auto input = GetStdHandle(STD_INPUT_HANDLE);
  return input && input != INVALID_HANDLE_VALUE && GetFileType(input) == FILE_TYPE_PIPE &&
    PeekNamedPipe(input, nullptr, 0, nullptr, &bytes, nullptr) && bytes == 0;
#else
  pollfd input{STDIN_FILENO, POLLIN, 0};
  return poll(&input, 1, 0) == 0;
#endif
}

// A native open, stop or analyzer may block. Leave release unconfirmed on forced exit.
class Lease {
  using Clock = std::chrono::steady_clock;
  const int64_t start = wallMs();
  const int64_t deadline;
  const Clock::time_point admitted = Clock::now();
  std::atomic<bool> stopped{false};
  std::thread guard;
public:
  explicit Lease(int64_t until) : deadline(until), guard([this] {
    while (!stopped) {
      if (!live()) std::_Exit(3);
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
  }) {}
  ~Lease() {stopped = true; guard.join();}
  bool live() const {
    const int64_t now = wallMs();
    return deadline > start && deadline - start <= 5000 && start <= now && now < deadline &&
      Clock::now() - admitted < std::chrono::milliseconds(deadline - start) && ownerPresent();
  }
};
}
