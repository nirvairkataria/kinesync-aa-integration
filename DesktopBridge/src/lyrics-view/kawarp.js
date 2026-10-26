/**
 * The app's moving artwork background (ExpoLyrics/components/lyrics/kawarp-*.ts)
 * in WebGL for the desktop lyrics view: the artwork is tinted and blurred once
 * into a 128 px texture, then warped by slow noise at 30 fps while a song plays.
 * Adapted from better-lyrics/kawarp, commit bb914faf44a394c8b05896b31b21edbb369b5596.
 * Copyright (c) 2026 Better Lyrics. MIT license, see DesktopBridge/THIRD_PARTY_LICENSES/Kawarp-LICENSE.
 */
(function () {
  "use strict";

  const TEXTURE_SIZE = 128;
  const BLUR_PASSES = 8;
  const FRAME_MS = 1000 / 30;
  const TRANSITION_MS = 1200;
  // Bound shader pixels like the app does: the canvas is scaled up by CSS.
  const MAX_RENDER_POINTS = 720;

  const VERTEX = `
attribute vec2 position;
varying vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

  const TINT = `
precision mediump float;
uniform sampler2D artwork;
varying vec2 vUv;
void main() {
  // Unflipped uploads keep the image's top row at t = 0, which is what the warp samples for the top.
  vec4 color = texture2D(artwork, vUv);
  float luma = dot(color.rgb, vec3(0.299, 0.587, 0.114));
  float darkMask = 1.0 - smoothstep(0.0, 0.5, luma);
  gl_FragColor = vec4(mix(color.rgb, vec3(0.16, 0.16, 0.24), darkMask * 0.15), 1.0);
}`;

  const BLUR = `
precision mediump float;
uniform sampler2D artwork;
uniform float offset;
varying vec2 vUv;
void main() {
  vec2 o = vec2(offset) / ${TEXTURE_SIZE}.0;
  gl_FragColor = 0.25 * (
    texture2D(artwork, vUv + vec2(-o.x, -o.y)) +
    texture2D(artwork, vUv + vec2( o.x, -o.y)) +
    texture2D(artwork, vUv + vec2(-o.x,  o.y)) +
    texture2D(artwork, vUv + vec2( o.x,  o.y)));
}`;

  const WARP = `
precision highp float;
uniform sampler2D previous;
uniform sampler2D current;
uniform vec2 resolution;
uniform float time;
uniform float blend;
varying vec2 vUv;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float hash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

void main() {
  // The app works in pixels from the top-left corner.
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 p = uv * resolution;
  float t = time * 0.08;
  vec2 center = uv - 0.5;
  float centerWeight = 1.0 - smoothstep(0.0, 0.7, length(center));
  float n1 = snoise(uv * 0.35 + vec2(t, t * 0.7));
  float n2 = snoise(uv * 0.35 + vec2(-t * 0.8, t * 0.5) + vec2(50.0));
  float n3 = snoise(uv * 0.9 + vec2(t * 1.2, -t) + vec2(100.0, 0.0));
  float n4 = snoise(uv * 0.9 + vec2(-t, t * 1.1) + vec2(0.0, 100.0));
  vec2 warp = vec2(n1 * 0.65 + n3 * 0.35, n2 * 0.65 + n4 * 0.35) * centerWeight;
  vec2 samplePos = clamp((uv + warp * 1.12) * 128.0, 0.5, 127.5) / 128.0;
  vec3 color = mix(texture2D(previous, samplePos).rgb, texture2D(current, samplePos).rgb, blend);
  color *= 1.0 - dot(center, center) * 0.3;
  float gray = dot(color, vec3(0.299, 0.587, 0.114));
  color = clamp(mix(vec3(gray), color, 1.5), 0.0, 1.0);
  color += (hash(vec3(floor(p), 0.0)) - 0.5) * 0.008;
  float visibility = 0.42 - 0.13 * smoothstep(0.45, 1.0, uv.y);
  gl_FragColor = vec4(mix(vec3(0.031, 0.035, 0.055), color, visibility), 1.0);
}`;

  function compile(gl, vertexSource, fragmentSource) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "Shader failed");
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, "position");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "Program failed");
    return program;
  }

  function makeTarget(gl) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TEXTURE_SIZE, TEXTURE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { texture, framebuffer };
  }

  /**
   * Draw the background into `canvas`. `fallback` (an <img>) shows a CSS blur
   * of the artwork where WebGL or the artwork's pixels are not available.
   */
  function createKawarp(canvas, fallback) {
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, preserveDrawingBuffer: false });
    let programs = null;
    try {
      if (gl) {
        programs = { tint: compile(gl, VERTEX, TINT), blur: compile(gl, VERTEX, BLUR), warp: compile(gl, VERTEX, WARP) };
        const quad = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      }
    } catch (error) {
      console.warn("Lyrics background: WebGL unavailable, using a still blur.", error);
      programs = null;
    }
    // Two blurred artwork textures: the one fading out and the one fading in.
    const targets = programs ? [makeTarget(gl), makeTarget(gl), makeTarget(gl), makeTarget(gl)] : [];
    let previous = targets[0];
    let current = targets[1];
    let hasArtwork = false;
    let time = 0;
    let blend = 1;
    let transitionStart = 0;
    let playing = false;
    let visible = true;
    let frame = 0;
    let lastFrameAt = 0;
    let loadToken = 0;
    let uri = "";

    function useProgram(program) {
      gl.useProgram(program);
      return (name) => gl.getUniformLocation(program, name);
    }

    function drawTo(target, width, height) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
      gl.viewport(0, 0, width, height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // Tint and eight Kawase passes, once per artwork (never per frame).
    function prepare(image, into) {
      const source = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      let uniform = useProgram(programs.tint);
      gl.uniform1i(uniform("artwork"), 0);
      const scratch = targets.find((target) => target !== previous && target !== current && target !== into);
      drawTo(scratch, TEXTURE_SIZE, TEXTURE_SIZE);
      gl.deleteTexture(source);
      uniform = useProgram(programs.blur);
      gl.uniform1i(uniform("artwork"), 0);
      // Ping-pong between the scratch texture and the destination; the last pass lands in `into`.
      let read = scratch;
      for (let pass = 0; pass < BLUR_PASSES; pass++) {
        const write = pass % 2 === 0 ? into : scratch;
        gl.bindTexture(gl.TEXTURE_2D, read.texture);
        gl.uniform1f(uniform("offset"), pass + 0.5);
        drawTo(write, TEXTURE_SIZE, TEXTURE_SIZE);
        read = write;
      }
      if (read !== into) {
        gl.bindTexture(gl.TEXTURE_2D, read.texture);
        gl.uniform1f(uniform("offset"), 0);
        drawTo(into, TEXTURE_SIZE, TEXTURE_SIZE);
      }
    }

    function resize() {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return false;
      const scale = Math.min(1, MAX_RENDER_POINTS / Math.max(width, height));
      const renderWidth = Math.max(1, Math.ceil(width * scale));
      const renderHeight = Math.max(1, Math.ceil(height * scale));
      if (canvas.width !== renderWidth || canvas.height !== renderHeight) {
        canvas.width = renderWidth;
        canvas.height = renderHeight;
      }
      return true;
    }

    function render() {
      if (!programs || !hasArtwork || !resize()) return;
      const uniform = useProgram(programs.warp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, previous.texture);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, current.texture);
      gl.uniform1i(uniform("previous"), 0);
      gl.uniform1i(uniform("current"), 1);
      gl.uniform2f(uniform("resolution"), canvas.width, canvas.height);
      gl.uniform1f(uniform("time"), time);
      gl.uniform1f(uniform("blend"), blend);
      drawTo(null, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE0);
    }

    // Frames run only while something moves: a playing song or a crossfade.
    function tick(now) {
      frame = 0;
      const transitioning = blend < 1;
      if (!visible || (!playing && !transitioning)) return;
      if (now - lastFrameAt >= FRAME_MS - 0.5) {
        if (playing) time += Math.min(64, now - (lastFrameAt || now)) / 1000;
        lastFrameAt = now;
        if (transitioning) blend = Math.min(1, (now - transitionStart) / TRANSITION_MS);
        render();
      }
      schedule();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(tick);
    }

    function showFallback(show) {
      fallback.hidden = !show;
      canvas.hidden = show;
    }

    function setArtwork(nextUri) {
      nextUri = String(nextUri || "");
      if (nextUri === uri) return;
      uri = nextUri;
      const token = ++loadToken;
      fallback.src = nextUri || "";
      if (!nextUri) {
        hasArtwork = false;
        showFallback(false);
        canvas.style.opacity = "0";
        return;
      }
      if (!programs) {
        showFallback(true);
        return;
      }
      const image = new Image();
      image.decoding = "async";
      if (/^https?:/i.test(nextUri)) image.crossOrigin = "anonymous";
      image.onload = () => {
        if (token !== loadToken) return;
        try {
          // Fade from what is on screen now to the new artwork.
          const spare = targets.find((target) => target !== previous && target !== current);
          const outgoing = current;
          prepare(image, spare);
          previous = hasArtwork ? outgoing : spare;
          current = spare;
          blend = hasArtwork ? 0 : 1;
          transitionStart = performance.now();
          hasArtwork = true;
          showFallback(false);
          canvas.style.opacity = "1";
          render();
          schedule();
        } catch (error) {
          // A cross-origin image without CORS cannot be read: keep the CSS blur.
          console.warn("Lyrics background: artwork pixels unavailable, using a still blur.", error);
          showFallback(true);
        }
      };
      image.onerror = () => {
        if (token === loadToken) showFallback(true);
      };
      image.src = nextUri;
    }

    function setPlaying(next) {
      playing = Boolean(next);
      lastFrameAt = 0;
      schedule();
    }

    function setVisible(next) {
      visible = Boolean(next);
      lastFrameAt = 0;
      if (visible) {
        render();
        schedule();
      }
    }

    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => render()) : null;
    observer?.observe(canvas);
    showFallback(!programs);
    return { setArtwork, setPlaying, setVisible, render, get webgl() { return Boolean(programs); } };
  }

  window.KineSyncKawarp = { createKawarp };
})();
