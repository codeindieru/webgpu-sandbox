const canvas = document.querySelector("canvas");
const button = document.querySelector("button");
const status = document.querySelector("output");

function stop(message) {
  status.textContent = message;
  throw new Error(message);
}

if (!navigator.gpu) stop("WebGPU недоступен");

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) stop("Адаптер не найден");

const device = await adapter.requestDevice();
const context = canvas.getContext("webgpu");
const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({ device, format });

document.querySelector("img").src = "robot.svg#field";
const W = 160;
const H = 90;
const cells = new Uint32Array(W * H);

function seed() {
  for (let x = 56; x <= 103; x++) {
    cells[49 * W + x] = 1;
    cells[50 * W + x] = 1;
  }
  for (let y = 41; y < 49; y++) {
    cells[y * W + 56] = 1;
    cells[y * W + 103] = 1;
  }
  for (let y = 15; y < 25; y++) {
    for (let x = 75; x < 85; x++) {
      cells[y * W + x] = 2;
    }
  }
}

const grid = device.createBuffer({
  size: cells.byteLength,
  usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    | GPUBufferUsage.COPY_SRC
});

const shader = device.createShaderModule({
  code: `
    @vertex
    fn vertex(@builtin(vertex_index) i: u32)
        -> @builtin(position) vec4f {
      let points = array<vec2f, 3>(
        vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3)
      );
      return vec4f(points[i], 0, 1);
    }

    @fragment
    fn shade(@builtin(position) pixel: vec4f)
        -> @location(0) vec4f {
      let depth = pixel.y / 540.0;
      let top = vec3f(0.06, 0.10, 0.18);
      let bottom = vec3f(0.35, 0.50, 0.55);
      let tint = mix(top, bottom, depth);
      return vec4f(tint, 0.64);
    }
  `
});

const blend = {
  color: {
    srcFactor: "src-alpha",
    dstFactor: "one-minus-src-alpha"
  },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
};

const pipeline = device.createRenderPipeline({
  layout: "auto",
  vertex: { module: shader, entryPoint: "vertex" },
  fragment: {
    module: shader, entryPoint: "shade",
    targets: [{ format, blend }]
  }
});

function paint(color) {
  const encoder = device.createCommandEncoder();
  const view = context.getCurrentTexture().createView();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{
      view,
      clearValue: color,
      loadOp: "clear",
      storeOp: "store"
    }]
  });
  pass.setPipeline(pipeline);
  pass.draw(3);
  pass.end();
  device.queue.submit([encoder.finish()]);
}

const blue = [0.16, 0.32, 0.46, 1];
const orange = [0.68, 0.39, 0.22, 1];

let alarm = false;
paint(blue);
status.textContent = "Всё спокойно";
button.disabled = false;

button.onclick = () => {
  alarm = !alarm;
  paint(alarm ? orange : blue);
  status.textContent = alarm ? "Тревога!" : "Всё спокойно";
};
