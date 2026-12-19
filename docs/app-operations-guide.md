# SIR. NETWORK App Operations Guide

This guide explains the everyday steps for watching the Live Hub and starting a live broadcast from a phone. It is written for operators who do not need technical knowledge.

## Watching a live broadcast

1. Open [sirwilliamnetwork.live](https://www.sirwilliamnetwork.live/).
2. Open **Live** or **Live Hub**.
3. The Live Hub is the place to find current broadcasts and previously published replays.
4. When the broadcast is active, choose **Open Live Stream**.
5. When the broadcast is not active, the page will say **Standby**. This means the stream has not started yet; it is not a problem with your phone.

## Starting a live broadcast from a phone

Use these steps when the host is broadcasting directly from a phone.

1. Open this exact link on the host's phone:

   <https://www.sirwilliamnetwork.live/owner/publish/camera>

2. Sign in with the host's SIR. NETWORK account.
3. If the phone asks whether SIR. NETWORK may use the camera and microphone, tap **Allow** for both.
4. Tap **Start camera**.
5. Wait until the camera preview appears and the page says the camera is ready.
6. Tap **Quick Go Live**.
7. Let the 3-2-1 countdown finish.
8. Keep the camera publisher page open for the entire broadcast. Closing the page or putting the phone to sleep for too long can end the broadcast automatically.

The host should use the camera-publisher link above, not the regular viewer page and not the **Streamer POV** link. The viewer page is for watching; the camera-publisher page is for starting the broadcast.

## Checking the Control Room

The Control Room is useful for confirming that the phone connected:

- **SIR database — pass:** the app can read its live information.
- **Browser camera session — pass:** the phone created a host session.
- **Browser camera feed — pass:** the camera and microphone are connected and publishing.
- **Camera signaling — pass:** the app can carry the camera connection between the host and viewers.

The broadcast cannot start until the browser camera session and browser camera feed are both ready. A database or signaling pass by itself does not mean that the phone camera is connected.

## If the phone does nothing

Try these steps in order:

1. Confirm the host is on the camera-publisher link, not `/live/stream`.
2. Close any other SIR. NETWORK camera-publisher page that is open on another phone or browser. Only one browser camera publisher can be active at a time.
3. Close and reopen the camera-publisher link.
4. Allow camera and microphone access when the phone asks.
5. If permission was denied earlier, open the phone's browser settings for `sirwilliamnetwork.live` and change **Camera** and **Microphone** to **Allow**.
6. Tap **Start camera** again and wait for the camera preview before tapping **Quick Go Live**.

If the Control Room still shows **Browser camera session — fail**, the phone did not create a host session. If it shows **Browser camera session — pass** but **Browser camera feed — fail**, the session exists but the camera or microphone has not connected yet.

## Important operating note

The live broadcast depends on the host phone staying connected to the camera-publisher page. If the phone loses permission, closes the page, loses its connection for too long, or the browser suspends the page, the app can automatically take the broadcast offline so viewers do not remain in a broken live room.
