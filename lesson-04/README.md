# Урок 4. Управление мышью в браузерной игре. Рисуем стены и песок

[Весь курс](../README.md) · [Старт](start/) · [Готовый код](result/main.js)

Добавим кисть, выбор материала и ластик. Ты сможешь построить вторую чашу прямо в браузере, провести стену быстрым движением и стереть часть дна.

## Перед началом

Если продолжаешь с урока 3, оставь свою папку «Моя игра». Для отдельного старта сделай копию [папки `start`](start/). Работай в копии, чтобы можно было начать заново.

Открой терминал в папке с `server.mjs`. Если сервер уже запущен из неё, оставь его работать. Иначе запусти его с помощью [Node.js LTS](https://nodejs.org/ru/download).

```sh
node server.mjs
```

Открой [localhost:8080](http://localhost:8080/) в Chrome с поддержкой WebGPU. Меняем только `main.js`. Номера строк относятся к [исходному файлу](start/main.js). После правок они сдвигаются, поэтому ищи нужное место по коду. Сохрани файл и обнови страницу после всех шагов.

## 1. Собираем кисть и панель инструментов

Всё новое сегодня дописываем в конец файла. Функция `tool` создаёт одну кнопку и возвращает её. Мы сохраняем кнопки в массиве, чтобы подсвечивать активную кисть.

Добавь в самый конец файла. Следующие части идут подряд до конца этого шага.

```js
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
```

### Кнопки выбора

Порядок имён важен. Номер кнопки совпадает с номером материала. Ластик записывает 0, камень — 1, песок — 2.

```js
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
```

### Отпечаток кисти

Отступаем на клетку от центра во все стороны. Получаем кисть 3 × 3. Проверяем координаты до вычисления индекса, иначе левая соседка нулевого столбца затронет предыдущий ряд.

```js
function dot(x, y) {
  for (let j = y - 1; j <= y + 1; j++) {
    for (let i = x - 1; i <= x + 1; i++) {
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      cells[j * W + i] = material;
    }
  }
}
```

### Линия между двумя точками

Из координат мыши вычитаем смещение холста в окне. Затем переводим пиксели в клетки по текущей ширине и высоте прямоугольника. Между двумя событиями проходим по длинной оси с шагом в одну клетку.

```js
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
```

### Нажатие и движение

При нажатии холст захватывает указатель. При отпускании захват снимается и мы забываем прошлое положение. Кнопка сброса использует функцию предыдущего урока.

```js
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
```

## Проверь себя

Нарисуй вторую чашу слева от первой. Поставь внутри несколько пятен песка, выбери ластик и сотри часть дна. Нажми «Сброс». Должна остаться только исходная чаша.

Уменьши окно и нарисуй линию возле правой границы. Если она уходит из-под курсора, проверь вычитание `box.left`, `box.top` и деление на видимые размеры холста.

## Задание

Как соединить две точки без дыр, даже если мышь перескочила несколько клеток за одно движение?

<details>
<summary>Показать решение</summary>

Возьми большее из абсолютных смещений по горизонтали и вертикали, но хотя бы 1. Для каждого шага от нуля до этого числа вычисли долю пути и округли обе координаты до ближайшей клетки. От 10 до 15 получается пять промежутков и шесть точек.

</details>

Если что-то пошло не так, открой консоль браузера, прочитай первую ошибку и сверь изменённый участок с [решением](result/main.js).

[Следующий урок →](../lesson-05/README.md)
