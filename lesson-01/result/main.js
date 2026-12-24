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
