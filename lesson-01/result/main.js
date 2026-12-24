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
