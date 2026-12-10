"use strict";
/* DeepGuard frontend — runs the Xception model 100% in-browser via TensorFlow.js.
 * Model sigmoid output = P(REAL); >=0.5 REAL else DEEPFAKE. No backend calls.
 */


(function () {
  var IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"];
  var VIDEO_EXTS = ["mp4", "mov", "webm", "avi"];

  var dropZone = document.getElementById("drop-zone");
  var fileInput = document.getElementById("file-input");
  var previewWrap = document.getElementById("preview-wrap");
  var previewImage = document.getElementById("preview-image");
  var previewVideo = document.getElementById("preview-video");
  var fileNameEl = document.getElementById("file-name");
  var fileSizeEl = document.getElementById("file-size");
  var removeBtn = document.getElementById("remove-file");
  var analyzeBtn = document.getElementById("analyze-btn");
  var analyzeLabel = document.getElementById("analyze-label");
  var analyzeSpinner = document.getElementById("analyze-spinner");
  var loadingStatus = document.getElementById("loading-status");
  var modelStatus = document.getElementById("model-status");
  var errorBox = document.getElementById("error-box");
  var errorMessage = document.getElementById("error-message");

  var resultCard = document.getElementById("result-card");
  var resultLabel = document.getElementById("result-label");
  var resultConfidence = document.getElementById("result-confidence");
  var confidenceMeter = document.getElementById("confidence-meter");
  var confidenceBar = document.getElementById("confidence-bar");
  var resultScore = document.getElementById("result-score");
  var resultFile = document.getElementById("result-file");
  var framesAnalyzedRow = document.getElementById("frames-analyzed-row");
  var framesAnalyzedEl = document.getElementById("frames-analyzed");
  var framesSection = document.getElementById("frames-section");
  var framesGrid = document.getElementById("frames-grid");

  var selectedFile = null;
  var selectedKind = null; // "image" | "video"
  var previewUrl = null;
  var analyzing = false;

  /* ---------------- helpers ---------------- */

  function extensionOf(name) {
    var parts = String(name || "").toLowerCase().split(".");
    return parts.length > 1 ? parts.pop() : "";
  }

  function kindOf(file) {
    var ext = extensionOf(file.name);
    if (IMAGE_EXTS.indexOf(ext) !== -1) return "image";
    if (VIDEO_EXTS.indexOf(ext) !== -1) return "video";
    // Fall back to MIME type when the extension is missing/unusual.
    if (file.type && file.type.indexOf("image/") === 0) return "image";
    if (file.type && file.type.indexOf("video/") === 0) return "video";
    return null;
  }

  function formatBytes(bytes) {
    if (!isFinite(bytes) || bytes < 0) return "Unknown size";
    if (bytes < 1024) return bytes + " B";
    var units = ["KB", "MB", "GB"];
    var value = bytes / 1024;
    var i = 0;
    while (value >= 1024 && i < units.length - 1) {
      value /= 1024;
      i += 1;
    }
    return value.toFixed(value >= 100 ? 0 : 1) + " " + units[i];
  }

  function clampPercent(value) {
    var n = Number(value);
    if (!isFinite(n)) return null;
    return Math.min(100, Math.max(0, n));
  }

  function formatScore(score) {
    var n = Number(score);
    if (!isFinite(n)) return "—";
    if (n >= 0 && n <= 1) return n.toFixed(4) + " (" + (n * 100).toFixed(1) + "%)";
    return String(n);
  }

  function formatFrameScore(score) {
    var n = Number(score);
    if (!isFinite(n)) return "";
    if (n >= 0 && n <= 1) return " " + (n * 100).toFixed(1) + "%";
    return " " + n;
  }

  function formatTimestamp(timestamp) {
    if (timestamp === null || timestamp === undefined || timestamp === "") return "—";
    var n = Number(timestamp);
    if (!isFinite(n)) return String(timestamp);
    var totalSeconds = Math.max(0, n);
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds - minutes * 60;
    var secText = seconds.toFixed(1);
    if (seconds < 10) secText = "0" + secText;
    return minutes + ":" + secText;
  }

  function normalizeLabel(label) {
    return String(label || "").trim().toUpperCase();
  }

  function isFakeLabel(label) {
    var l = normalizeLabel(label);
    return l === "DEEPFAKE" || l === "FAKE";
  }

  function isRealLabel(label) {
    return normalizeLabel(label) === "REAL";
  }

  function thumbnailSrc(thumbnailBase64) {
    if (!thumbnailBase64) return null;
    var value = String(thumbnailBase64).trim();
    if (!value) return null;
    if (value.indexOf("data:") === 0) return value;
    return "data:image/jpeg;base64," + value;
  }

  function showError(message) {
    errorMessage.textContent = " " + message;
    errorBox.hidden = false;
  }

  function clearError() {
    errorMessage.textContent = "";
    errorBox.hidden = true;
  }

  /* ---------------- file selection ---------------- */

  function clearPreviewUrl() {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
  }

  function resetSelection() {
    selectedFile = null;
    selectedKind = null;
    clearPreviewUrl();
    fileInput.value = "";
    previewImage.hidden = true;
    previewImage.removeAttribute("src");
    previewVideo.hidden = true;
    previewVideo.removeAttribute("src");
    previewVideo.load();
    previewWrap.hidden = true;
    fileNameEl.textContent = "";
    fileSizeEl.textContent = "";
    analyzeBtn.disabled = true;
  }

  function selectFile(file) {
    clearError();
    if (!file) return;

    var kind = kindOf(file);
    if (!kind) {
      resetSelection();
      showError(
        "Unsupported file type. Please choose an image (JPG, PNG, WebP) " +
        "or a video (MP4, MOV, WebM, AVI)."
      );
      return;
    }

    resetSelection();
    selectedFile = file;
    selectedKind = kind;
    previewUrl = URL.createObjectURL(file);

    if (kind === "image") {
      previewImage.src = previewUrl;
      previewImage.hidden = false;
    } else {
      previewVideo.src = previewUrl;
      previewVideo.hidden = false;
    }

    fileNameEl.textContent = file.name;
    fileSizeEl.textContent =
      formatBytes(file.size) + " · " + (kind === "image" ? "Image" : "Video");
    previewWrap.hidden = false;
    analyzeBtn.disabled = false;
    resultCard.hidden = true;
  }

  dropZone.addEventListener("click", function () {
    if (!analyzing) fileInput.click();
  });

  dropZone.addEventListener("keydown", function (event) {
    if ((event.key === "Enter" || event.key === " ") && !analyzing) {
      event.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener("change", function () {
    if (fileInput.files && fileInput.files.length > 0) {
      selectFile(fileInput.files[0]);
    }
  });

  ["dragenter", "dragover"].forEach(function (eventName) {
    dropZone.addEventListener(eventName, function (event) {
      event.preventDefault();
      event.stopPropagation();
      dropZone.classList.add("drag-over");
    });
  });

  ["dragleave", "dragend"].forEach(function (eventName) {
    dropZone.addEventListener(eventName, function (event) {
      event.preventDefault();
      event.stopPropagation();
      dropZone.classList.remove("drag-over");
    });
  });

  dropZone.addEventListener("drop", function (event) {
    event.preventDefault();
    event.stopPropagation();
    dropZone.classList.remove("drag-over");
    if (analyzing) return;
    var files = event.dataTransfer && event.dataTransfer.files;
    if (files && files.length > 0) selectFile(files[0]);
  });

  // Stop the browser navigating away if a file is dropped outside the zone.
  ["dragover", "drop"].forEach(function (eventName) {
    document.addEventListener(eventName, function (event) {
      event.preventDefault();
    });
  });

  removeBtn.addEventListener("click", function () {
    if (analyzing) return;
    clearError();
    resetSelection();
    resultCard.hidden = true;
  });

  /* ---------------- result rendering ---------------- */

  function renderFrames(frames) {
    framesGrid.textContent = "";
    if (!Array.isArray(frames) || frames.length === 0) {
      framesSection.hidden = true;
      return;
    }

    frames.forEach(function (frame) {
      frame = frame || {};
      var card = document.createElement("div");
      card.className = "frame-card";

      var src = thumbnailSrc(frame.thumbnail_base64);
      if (src) {
        var img = document.createElement("img");
        img.className = "frame-thumb";
        img.src = src;
        img.alt = "Video frame at " + formatTimestamp(frame.timestamp);
        img.loading = "lazy";
        card.appendChild(img);
      } else {
        var placeholder = document.createElement("div");
        placeholder.className = "frame-thumb frame-thumb--empty";
        placeholder.textContent = "No thumbnail";
        card.appendChild(placeholder);
      }

      var meta = document.createElement("div");
      meta.className = "frame-meta";

      var time = document.createElement("span");
      time.className = "frame-time";
      time.textContent = formatTimestamp(frame.timestamp);
      meta.appendChild(time);

      var chip = document.createElement("span");
      var label = normalizeLabel(frame.label) || "UNKNOWN";
      chip.className =
        "chip " +
        (isRealLabel(label)
          ? "chip--real"
          : isFakeLabel(label)
            ? "chip--fake"
            : "chip--unknown");
      chip.textContent = label + formatFrameScore(frame.score);
      meta.appendChild(chip);

      card.appendChild(meta);
      framesGrid.appendChild(card);
    });

    framesSection.hidden = false;
  }

  function renderResult(data, file) {
    var label = normalizeLabel(data.label) || "UNKNOWN";
    var confidence = clampPercent(data.confidence);

    resultCard.classList.remove("is-real", "is-fake");
    if (isRealLabel(label)) resultCard.classList.add("is-real");
    if (isFakeLabel(label)) resultCard.classList.add("is-fake");

    resultLabel.textContent = label;
    resultConfidence.textContent =
      confidence === null ? "—" : confidence.toFixed(1) + "%";
    resultScore.textContent = formatScore(data.score);
    resultFile.textContent = file ? file.name : "—";

    if (data.frames_analyzed !== undefined && data.frames_analyzed !== null) {
      framesAnalyzedEl.textContent = String(data.frames_analyzed);
      framesAnalyzedRow.hidden = false;
    } else {
      framesAnalyzedRow.hidden = true;
    }

    renderFrames(data.frames);

    resultCard.hidden = false;

    // Animate the meter from 0 to the confidence value.
    confidenceBar.style.width = "0%";
    confidenceMeter.setAttribute(
      "aria-valuenow",
      confidence === null ? "0" : String(Math.round(confidence))
    );
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        confidenceBar.style.width =
          (confidence === null ? 0 : confidence) + "%";
      });
    });

    resultCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* ---------------- in-browser model ---------------- */

  var modelPromise = null;

  function setModelStatus(text) {
    if (modelStatus) modelStatus.textContent = text;
  }

  function loadModel() {
    if (modelPromise) return modelPromise;
    if (typeof tf === "undefined") {
      return Promise.reject(new Error("TensorFlow.js failed to load. Check your internet connection and reload."));
    }
    setModelStatus("Downloading AI model (one-time, ~21 MB)… 0%");
    modelPromise = tf.loadGraphModel("model/model.json", {
      onProgress: function (fraction) {
        setModelStatus("Downloading AI model (one-time, ~21 MB)… " + Math.round(fraction * 100) + "%");
      }
    }).then(function (model) {
      setModelStatus("Warming up model…");
      var dummy = tf.zeros([1, 224, 224, 3]);
      return Promise.resolve(model.executeAsync ? model.executeAsync(dummy) : model.predict(dummy))
        .then(function (out) {
          dummy.dispose();
          if (Array.isArray(out)) out.forEach(function (t) { t.dispose(); });
          else if (out && out.dispose) out.dispose();
          setModelStatus("AI model ready — analysis runs on your device.");
          return model;
        });
    }).catch(function (err) {
      modelPromise = null;
      setModelStatus("Model failed to load. Check your connection and try again.");
      throw err;
    });
    return modelPromise;
  }

  function canvasToScore(model, canvas) {
    return tf.tidy(function () {
      var input = tf.browser.fromPixels(canvas).toFloat().div(127.5).sub(1).expandDims(0);
      var out = model.predict(input);
      return Array.isArray(out) ? out[0] : out;
    }).data().then(function (data) { return Number(data[0]); });
  }

  function drawToCanvas(source, w, h) {
    var canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(source, 0, 0, w, h);
    return canvas;
  }

  function loadImageElement(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("Could not read the selected file as an image.")); };
      img.src = url;
    });
  }

  function analyzeImage(model, file) {
    var url = URL.createObjectURL(file);
    return loadImageElement(url).then(function (img) {
      var canvas = drawToCanvas(img, 224, 224);
      return canvasToScore(model, canvas);
    }).then(function (score) {
      URL.revokeObjectURL(url);
      return score;
    }, function (err) { URL.revokeObjectURL(url); throw err; });
  }

  function seekVideo(video, time) {
    return new Promise(function (resolve, reject) {
      var done = false;
      function onSeeked() { cleanup(); resolve(); }
      function onError() { cleanup(); reject(new Error("Could not read a frame from this video.")); }
      function cleanup() {
        if (done) return; done = true;
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("error", onError);
      }
      video.addEventListener("seeked", onSeeked);
      video.addEventListener("error", onError);
      video.currentTime = time;
      setTimeout(function () { if (!done) { cleanup(); resolve(); } }, 4000);
    });
  }

  function analyzeVideo(model, file, onProgress) {
    var url = URL.createObjectURL(file);
    var video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.preload = "auto";
    video.src = url;
    return new Promise(function (resolve, reject) {
      video.onloadedmetadata = function () { resolve(); };
      video.onerror = function () { reject(new Error("Your browser could not open this video. Try MP4 or WebM.")); };
    }).then(function () {
      var duration = video.duration;
      if (!isFinite(duration) || duration <= 0) throw new Error("Could not read this video's duration.");
      if (duration > 60.5) throw new Error("Video is " + duration.toFixed(1) + "s; maximum allowed is 60s.");
      var times = [];
      for (var t = 0; t < duration; t += 0.5) times.push(Math.min(t, Math.max(0, duration - 0.05)));
      if (times.length === 0) times.push(0);
      var frames = [];
      var chain = Promise.resolve();
      times.forEach(function (time, i) {
        chain = chain.then(function () {
          if (onProgress) onProgress(i + 1, times.length);
          return seekVideo(video, time).then(function () {
            var canvas = drawToCanvas(video, 224, 224);
            var thumbCanvas = drawToCanvas(video, 160, Math.max(1, Math.round(160 * video.videoHeight / Math.max(1, video.videoWidth))));
            var thumb = thumbCanvas.toDataURL("image/jpeg", 0.7);
            return canvasToScore(model, canvas).then(function (score) {
              frames.push({
                timestamp: Math.round(time * 100) / 100,
                score: score,
                label: score >= 0.5 ? "REAL" : "DEEPFAKE",
                thumbnail_base64: thumb
              });
            });
          });
        });
      });
      return chain.then(function () { return frames; });
    }).then(function (frames) {
      URL.revokeObjectURL(url);
      return frames;
    }, function (err) { URL.revokeObjectURL(url); throw err; });
  }

  function resultFromScore(score, extra) {
    var label = score >= 0.5 ? "REAL" : "DEEPFAKE";
    var data = {
      label: label,
      score: score,
      confidence: Math.round((label === "REAL" ? score : 1 - score) * 10000) / 100
    };
    if (extra) for (var k in extra) data[k] = extra[k];
    return data;
  }

  /* ---------------- analysis ---------------- */

  function setAnalyzing(active) {
    analyzing = active;
    analyzeBtn.disabled = active || !selectedFile;
    analyzeSpinner.hidden = !active;
    analyzeLabel.textContent = active ? "Analyzing…" : "Analyze";
    loadingStatus.hidden = !active;
    removeBtn.disabled = active;
  }

  // Sample buttons
  document.querySelectorAll(".sample-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (analyzing) return;
      clearError();
      fetch(btn.getAttribute("data-sample"))
        .then(function (r) { if (!r.ok) throw new Error("Sample not found."); return r.blob(); })
        .then(function (blob) {
          selectFile(new File([blob], btn.getAttribute("data-name"), { type: "image/jpeg" }));
        })
        .catch(function () { showError("Could not load the sample image."); });
    });
  });

  analyzeBtn.addEventListener("click", function () {
    if (!selectedFile || analyzing) return;
    clearError();
    resultCard.hidden = true;
    setAnalyzing(true);
    var fileAtStart = selectedFile;
    var kindAtStart = selectedKind;
    loadingStatus.textContent = "Loading AI model…";

    loadModel()
      .then(function (model) {
        if (kindAtStart === "video") {
          loadingStatus.textContent = "Analysing video frames…";
          return analyzeVideo(model, fileAtStart, function (done, total) {
            loadingStatus.textContent = "Analysing frame " + done + " of " + total + "…";
          }).then(function (frames) {
            if (!frames.length) throw new Error("No frames could be extracted from the video.");
            var avg = frames.reduce(function (s, f) { return s + f.score; }, 0) / frames.length;
            return resultFromScore(avg, { frames_analyzed: frames.length, frames: frames });
          });
        }
        loadingStatus.textContent = "Analysing image…";
        return analyzeImage(model, fileAtStart).then(function (score) {
          return resultFromScore(score);
        });
      })
      .then(function (data) { renderResult(data, fileAtStart); })
      .catch(function (error) {
        showError(error && error.message ? error.message : "Analysis failed. Please try another file.");
      })
      .then(function () { setAnalyzing(false); });
  });
})();

/* DeepGuard site chrome: mobile nav, reveal animations, FAQ accordion. */
(function () {
  "use strict";

  var navToggle = document.getElementById("nav-toggle");
  var siteNav = document.getElementById("site-nav");

  if (navToggle && siteNav) {
    navToggle.addEventListener("click", function () {
      var open = siteNav.classList.toggle("is-open");
      navToggle.setAttribute("aria-expanded", open ? "true" : "false");
      navToggle.setAttribute(
        "aria-label",
        open ? "Close navigation menu" : "Open navigation menu"
      );
    });

    siteNav.addEventListener("click", function (event) {
      if (event.target && event.target.tagName === "A") {
        siteNav.classList.remove("is-open");
        navToggle.setAttribute("aria-expanded", "false");
        navToggle.setAttribute("aria-label", "Open navigation menu");
      }
    });
  }

  // Reveal sections as they scroll into view (graceful without JS/IO).
  var revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && revealEls.length > 0) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08 }
    );
    revealEls.forEach(function (el) {
      observer.observe(el);
    });
  } else {
    revealEls.forEach(function (el) {
      el.classList.add("is-visible");
    });
  }

  // FAQ: keep only one answer open at a time.
  var faqItems = document.querySelectorAll(".faq-item");
  faqItems.forEach(function (item) {
    item.addEventListener("toggle", function () {
      if (!item.open) return;
      faqItems.forEach(function (other) {
        if (other !== item) other.open = false;
      });
    });
  });
})();
