"use strict";

window.expandTabCapture = (() => {
  const maxBytes = 550000;
  const error = code => Object.assign(new Error(code),{code});
  let active = false;

  function available() {
    try {
      const mobile = navigator.userAgentData?.mobile ||
        /Android|iPhone|iPad|iPod|Mobile|IEMobile|HarmonyOS|Kindle|Silk/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      return !mobile && window.isSecureContext === true && typeof File === "function" &&
        typeof navigator.mediaDevices?.getDisplayMedia === "function";
    } catch { return false; }
  }

  function stop(stream) {
    if (!stream) return;
    const tracks = new Set();
    for (const method of ["getTracks","getVideoTracks","getAudioTracks"]) {
      try { for (const track of stream[method]?.() || []) tracks.add(track); } catch {}
    }
    for (const track of tracks) {
      try { track.stop(); } catch {}
    }
  }

  // Capture hints cannot constrain the system picker or establish which site
  // is in a tab. Only the returned video track can confirm the surface type.
  function isTab(track) {
    try { return track?.kind === "video" && track.getSettings().displaySurface === "browser"; }
    catch { return false; }
  }

  function capture({signal} = {}) {
    return new Promise((resolve,reject) => {
      if (signal?.aborted) return reject(error("cancelled"));
      if (!available()) return reject(error("unsupported"));
      if (active) return reject(error("failed"));
      active = true;
      let stream, track, video, canvas, timer, done = false;
      const cancel = () => finish("cancelled");
      const videoError = () => { if (video) finish("failed"); };
      function deadline(ms) {
        clearTimeout(timer);
        timer = setTimeout(() => finish("failed"),ms);
      }
      function release() {
        const element = video;
        video = null;
        try { track?.removeEventListener("ended",cancel); } catch {}
        stop(stream);
        stream = track = null;
        if (element) {
          try { element.onloadeddata = element.onplaying = element.onerror = null; } catch {}
          try { element.pause(); } catch {}
          try { element.srcObject = null; } catch {}
        }
      }
      function clearCanvas(target) {
        try { if (target) target.width = target.height = 0; } catch {}
      }
      function finish(code,file) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { signal?.removeEventListener("abort",cancel); } catch {}
        release();
        clearCanvas(canvas);
        active = false;
        if (code) reject(error(code));
        else resolve(file);
      }
      function paint(source,width,height,scale) {
        const target = document.createElement("canvas");
        try {
          target.width = Math.max(1,Math.round(width*scale));
          target.height = Math.max(1,Math.round(height*scale));
          target.getContext("2d",{alpha:false}).drawImage(source,0,0,target.width,target.height);
          return target;
        } catch (err) {
          clearCanvas(target);
          throw err;
        }
      }
      function encode(attempt = 0) {
        const qualities = [.88,.76,.65,.76,.65,.68];
        canvas.toBlob(blob => {
          if (done) return;
          try {
            if (!blob?.size || blob.type !== "image/jpeg") return finish("failed");
            if (blob.size <= maxBytes) {
              return finish(null,new File([blob],"result-page.jpg",{type:"image/jpeg"}));
            }
            if (attempt + 1 >= qualities.length) return finish("failed");
            // Retry from the same still, never request another video frame.
            if (attempt === 2 || attempt === 4) {
              const prior = canvas;
              const scale = Math.min(.85,Math.sqrt(maxBytes/blob.size)*.9);
              if (scale*Math.max(prior.width,prior.height) < 960) return finish("failed");
              canvas = paint(prior,prior.width,prior.height,scale);
              clearCanvas(prior);
            }
            encode(attempt+1);
          } catch { finish("failed"); }
        },"image/jpeg",qualities[attempt]);
      }
      function frame() {
        if (done || !video || video.readyState < 2) return;
        try {
          if (!isTab(track)) return finish("wrong_surface");
          if (track.readyState !== "live") return cancel();
          const w = video.videoWidth, h = video.videoHeight;
          if (!(w > 0 && h > 0)) return finish("failed");
          canvas = paint(video,w,h,Math.min(1,2304/Math.max(w,h),Math.sqrt(3200000/(w*h))));
          release();
          deadline(10000);
          encode();
        } catch { finish("failed"); }
      }
      function selected(result) {
        // The web page cannot dismiss a pending system chooser.
        if (done) return stop(result);
        stream = result;
        try {
          const tracks = stream.getTracks();
          if (tracks.length !== 1 || !isTab(tracks[0])) return finish("wrong_surface");
          track = tracks[0];
          if (track.readyState !== "live") return cancel();
          track.addEventListener("ended",cancel);
          deadline(8000);
          video = document.createElement("video");
          video.muted = video.playsInline = true;
          video.onloadeddata = video.onplaying = frame;
          video.onerror = videoError;
          video.srcObject = stream;
          video.play().then(frame,videoError);
        } catch { finish("failed"); }
      }
      function declined(err) {
        if (["AbortError","NotAllowedError"].includes(err?.name)) return cancel();
        finish(err?.name === "NotSupportedError" ? "unsupported" : "failed");
      }
      try {
        signal?.addEventListener("abort",cancel,{once:true});
        deadline(90000);
        // Call synchronously in the click handler's transient activation.
        navigator.mediaDevices.getDisplayMedia({
          video:{displaySurface:"browser"}, audio:false, selfBrowserSurface:"exclude",
          surfaceSwitching:"exclude", monitorTypeSurfaces:"exclude", systemAudio:"exclude"
        }).then(selected,declined);
      } catch (err) { declined(err); }
    });
  }
  return {available,capture};
})();
