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

function makeBuffer(byteLength) {
  return device.createBuffer({
    size: byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
      | GPUBufferUsage.COPY_SRC
  });
}

let grid = makeBuffer(cells.byteLength);
let other = makeBuffer(cells.byteLength);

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

    @group(0) @binding(0)
    var<storage, read> cells: array<u32>;

    @fragment
    fn shade(@builtin(position) pixel: vec4f)
        -> @location(0) vec4f {
      let x = u32(pixel.x) / 6u;
      let y = u32(pixel.y) / 6u;
      let kind = cells[y * 160u + x];

      let grain = (x * 17u + y * 31u + x * y) % 13u;
      let light = 0.94 + f32(grain) * 0.01;
      if (kind == 1u) {
        return vec4f(vec3f(0.51, 0.58, 0.52) * light, 1);
      }
      if (kind == 2u) {
        return vec4f(vec3f(0.91, 0.71, 0.41) * light, 1);
      }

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

function makeGroup(buffer) {
  return device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer } }]
  });
}
let group = makeGroup(grid);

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
  pass.setBindGroup(0, group);
  pass.draw(3);
  pass.end();
  device.queue.submit([encoder.finish()]);
}

const blue = [0.16, 0.32, 0.46, 1];
const orange = [0.68, 0.39, 0.22, 1];

let alarm = false;
function draw() {
  paint(alarm ? orange : blue);
}

function upload() {
  device.queue.writeBuffer(grid, 0, cells);
  draw();
}

let tick = 0;
let running = true;
function reset() {
  tick = 0;
  cells.fill(0);
  seed();
  upload();
}

reset();
status.textContent = "Всё спокойно";
button.disabled = false;

button.onclick = () => {
  alarm = !alarm;
  draw();
  status.textContent = alarm ? "Тревога!" : "Всё спокойно";
};

const tools = document.createElement("div");
tools.id = "tools";
canvas.parentElement.append(tools);

function tool(label, action) {
  const item = document.createElement("button");
  item.textContent = label;
  item.onclick = action;
  tools.append(item);
  return item;
}

let material = 1;
const names = ["Ластик", "Камень", "Песок"];
const brushes = names.map((name, id) => {
  return tool(name, () => choose(id));
});

function choose(id) {
  material = id;
  brushes.forEach((item, i) => {
    item.setAttribute("aria-pressed", i === id);
  });
}
choose(1);

function dot(x, y) {
  for (let j = y - 1; j <= y + 1; j++) {
    for (let i = x - 1; i <= x + 1; i++) {
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      cells[j * W + i] = material;
    }
  }
}

let previous = null;
function stroke(event) {
  const box = canvas.getBoundingClientRect();
  const x = Math.floor((event.clientX - box.left) * W / box.width);
  const y = Math.floor((event.clientY - box.top) * H / box.height);
  if (x < 0 || y < 0 || x >= W || y >= H) {
    previous = null;
    return;
  }

  const from = previous ?? { x, y };
  const dx = x - from.x;
  const dy = y - from.y;
  const count = Math.max(1, Math.abs(dx), Math.abs(dy));
  for (let n = 0; n <= count; n++) {
    const t = n / count;
    dot(Math.round(from.x + dx * t), Math.round(from.y + dy * t));
  }
  previous = { x, y };
  upload();
}

canvas.style.touchAction = "none";
canvas.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  previous = null;
  stroke(event);
};
canvas.onpointermove = event => {
  if (canvas.hasPointerCapture(event.pointerId)) stroke(event);
};
canvas.onlostpointercapture = () => { previous = null; };

const restart = tool("Сброс", reset);

function stepCPU(data, width, height, tick) {
  const phase = tick % 2;
  for (let y = phase; y + 1 < height; y += 2) {
    for (let x = 0; x < width; x++) {
      const a = y * width + x;
      const b = a + width;
      if (data[a] === 2 && data[b] === 0) {
        data[a] = 0;
        data[b] = 2;
      }
    }
  }
}

function step() {
  stepCPU(cells, W, H, tick++);
  upload();
}

const pause = tool("Пауза", () => {
  running = !running;
  pause.textContent = running ? "Пауза" : "Пуск";
});

const once = tool("Шаг", () => {
  running = false;
  pause.textContent = "Пуск";
  step();
});

setInterval(() => {
  if (running) step();
}, 40);
