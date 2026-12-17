# Local video inputs

Both inputs are off by default. Building or starting the runtime never
starts a camera. No camera, movement, audio or permission prompt belongs
in a source test.

## Host checks

Use a private build directory outside the checkout. The scripts compile
the shared C++20 test and run it on synthetic values. They compile the
matching platform adapter without running it.

- On macOS, use the Xcode command line tools and
  `sh modules/companions/native/vision/check.sh "$BUILD_DIR"`.
  The result is `bunny-visual-mac`.
- On Windows, use a Visual Studio 2022 x64 developer shell with a current
  Windows SDK and
  `modules\companions\native\vision\check.cmd "%BUILD_DIR%"`.
  The result is `bunny-visual-windows.exe`.
- On Linux with a C++20 compiler, the shell command runs the shared tests
  only. It cannot qualify either host.

## Selected input

The local owner calls `startSelectedVideo` from
`@jimmie-potts/companions/vision` with the reviewed executable's absolute
path, private origin, dedicated token, current permission function, abort
signal and one `SelectedView`. Use HTTPS for the private gateway. HTTP is
limited to loopback. Keep selection and credentials private. Never send
the token or device ID in a command line. The local owner must abort the
signal immediately on revocation, changed view or coverage, head movement
or shutdown. Closing the connection also retires the helper. A new
selection requires a new authorization and session.

For each view, qualify its device, zone revision and allowed purposes per
zone against the private plan and floor. Each zone also requires a private
`region` with normalized `left`, `top`, `right` and `bottom` edges in the
camera's original, unmirrored image, measured from its top left. Regions
must be disjoint. Qualify only a view that separates the relevant people
and zones. A face box must fit inside the requested region. For posture
both sets of leg landmarks must fit. A bystander outside the selected
region or a second detection makes the association ambiguous. Advance the view revision for
any change. No untested view is eligible. A generation or view revision
does not establish a person's identity.

- On the Mac, select only the verified Reachy Lite sibling video UID.
  [AVFoundation](https://developer.apple.com/documentation/avfoundation/avcapturedevice)
  checks permission and contention before acquisition. The helper uses a
  video data output with no audio or muxed source. The robot media server
  stays off. [Vision](https://developer.apple.com/documentation/vision/vndetecthumanbodyposerequest)
  can supply a conservative side-view posture hint only when both legs
  agree. The landmark thresholds are synthetic starting values. They
  have no measured apartment accuracy.
- On Windows, bind both the symbolic device ID and the source group.
  The [activity monitor](https://learn.microsoft.com/en-us/windows/win32/api/mfidl/nn-mfidl-imfsensoractivitymonitor)
  must establish that no other process is streaming. A missing report
  refuses use. A [shared, video-only reader](https://learn.microsoft.com/en-us/windows/apps/develop/camera/process-media-frames-with-mediaframereader)
  takes the latest color preview frame. The built-in detector supplies no
  posture evidence. Leave that purpose unselected on Windows.

The local adapter checks the selection again on acquisition. It accepts
only one sample newer than the start and at most 500 ms old. A single
visible face supports an unnamed sighting or a visit. Multiple faces
make the association ambiguous. These detectors never return a name,
match an enrolled profile, or infer cooking from a face. More specific
matches and kitchen hints require a qualified local analyzer. The
synthetic tests substitute one to exercise those consumer paths.

A probe checks access without opening a stream. The private input pipe stays open
while the child has authority. It carries only device selection, a local
deadline reduced by clock uncertainty and a cleanup allowance, and the
selected region. A watchdog checks elapsed time, wall time and pipe
ownership independently of the capture thread. A broken pipe or timeout
forces exit even during initialization or analysis. An interrupted exit
does not confirm release. The output contains at most one sample
time and a closed hint back. Frames stay in the process. The host
discards stderr and refuses oversized or extra output. A clean refusal
exits with 2, an ambiguous observation with 4. An unexpected exit or
missing release confirmation quarantines that input. Inspect the local
owner and release before explicitly restarting it. Do not retry the
event or switch devices automatically.
