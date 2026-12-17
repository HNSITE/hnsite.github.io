// 작은 빙고판 그림. 홈과 빙고 첫 화면에서 함께 쓴다.

// 가로·세로·대각선 줄을 센다. 완성한 줄에 든 칸은 진하게 표시한다.
export function boardProgress(room, board) {
  const size = Number(room?.size) || 0;
  const total = size * size;
  const cells = board?.checkedCells || {};
  const checked = new Set();
  for (let i = 0; i < total; i += 1) if (cells[String(i)] === true) checked.add(i);
  const lines = [];
  for (let a = 0; a < size; a += 1) {
    lines.push(Array.from({ length: size }, (_, b) => a * size + b));
    lines.push(Array.from({ length: size }, (_, b) => b * size + a));
  }
  if (size) {
    lines.push(Array.from({ length: size }, (_, i) => i * size + i));
    lines.push(Array.from({ length: size }, (_, i) => i * size + (size - 1 - i)));
  }
  const done = lines.filter((line) => line.every((i) => checked.has(i)));
  return { size, total, checked, completed: done.length, inLine: new Set(done.flat()) };
}

export function miniBoard(progress) {
  const board = document.createElement("span");
  board.className = "mini-board";
  board.setAttribute("aria-hidden", "true");
  board.style.setProperty("--n", progress.size || 1);
  for (let i = 0; i < progress.total; i += 1) {
    const cell = document.createElement("i");
    if (progress.inLine.has(i)) cell.className = "line";
    else if (progress.checked.has(i)) cell.className = "on";
    board.append(cell);
  }
  return board;
}
