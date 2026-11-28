/**
 * Grid contracts: Spiralize Matrix, Unique Paths in a Grid (I/II), Shortest
 * Path in a Grid, Largest Rectangle in a Matrix.
 */
import { asBinaryGrid, asInteger, asMatrix, asPair } from "./input";

export function spiralizeMatrix(data: unknown): number[] {
  const matrix = asMatrix(data);
  const out: number[] = [];
  let top = 0;
  let bottom = matrix.length - 1;
  let left = 0;
  let right = matrix[0].length - 1;
  while (top <= bottom && left <= right) {
    for (let c = left; c <= right; c++) out.push(matrix[top][c]);
    top++;
    for (let r = top; r <= bottom; r++) out.push(matrix[r][right]);
    right--;
    if (top <= bottom) {
      for (let c = right; c >= left; c--) out.push(matrix[bottom][c]);
      bottom--;
    }
    if (left <= right) {
      for (let r = bottom; r >= top; r--) out.push(matrix[r][left]);
      left++;
    }
  }
  return out;
}

/** Right/down paths across an empty `[rows, columns]` grid. */
export function uniquePathsInAGridI(data: unknown): number {
  const [rowsRaw, columnsRaw] = asPair(data);
  const rows = asInteger(rowsRaw);
  const columns = asInteger(columnsRaw);
  return uniquePathsInAGridII(
    Array.from({ length: rows }, () => new Array<number>(columns).fill(0)),
  );
}

/** Right/down paths across a grid where 1 marks an obstacle. */
export function uniquePathsInAGridII(data: unknown): number {
  const grid = asBinaryGrid(data);
  const width = grid[0].length;
  const ways = new Array<number>(width).fill(0);
  ways[0] = 1;
  for (const row of grid) {
    for (let c = 0; c < width; c++) {
      if (row[c] === 1) ways[c] = 0;
      else if (c > 0) ways[c] += ways[c - 1];
    }
  }
  return ways[width - 1];
}

const MOVES: readonly { readonly dy: number; readonly dx: number; readonly letter: string }[] = [
  { dy: -1, dx: 0, letter: "U" },
  { dy: 1, dx: 0, letter: "D" },
  { dy: 0, dx: -1, letter: "L" },
  { dy: 0, dx: 1, letter: "R" },
];

/** A shortest UDLR path from top-left to bottom-right avoiding 1-cells, or "" if none. */
export function shortestPathInAGrid(data: unknown): string {
  const grid = asBinaryGrid(data);
  const height = grid.length;
  const width = grid[0].length;
  if (grid[0][0] === 1) return "";
  const from = new Array<number>(height * width).fill(-1);
  const via = new Array<string>(height * width).fill("");
  const target = height * width - 1;
  from[0] = 0;
  const queue = [0];
  for (let head = 0; head < queue.length && from[target] === -1; head++) {
    const cell = queue[head];
    const y = Math.floor(cell / width);
    const x = cell % width;
    for (const move of MOVES) {
      const ny = y + move.dy;
      const nx = x + move.dx;
      if (ny < 0 || ny >= height || nx < 0 || nx >= width || grid[ny][nx] === 1) continue;
      const next = ny * width + nx;
      if (from[next] !== -1) continue;
      from[next] = cell;
      via[next] = move.letter;
      queue.push(next);
    }
  }
  if (from[target] === -1) return "";
  const path: string[] = [];
  for (let cell = target; cell !== 0; cell = from[cell]) path.push(via[cell]);
  return path.reverse().join("");
}

/** `[[top, left], [bottom, right]]` of a largest all-zero rectangle. */
export function largestRectangleInAMatrix(data: unknown): [[number, number], [number, number]] {
  const grid = asBinaryGrid(data);
  const width = grid[0].length;
  const heights = new Array<number>(width).fill(0);
  let best = { area: 0, top: 0, left: 0, bottom: 0, right: 0 };
  grid.forEach((row, r) => {
    for (let c = 0; c < width; c++) heights[c] = row[c] === 0 ? heights[c] + 1 : 0;
    // Largest rectangle in the histogram ending at row r (monotonic stack).
    const stack: number[] = [];
    for (let c = 0; c <= width; c++) {
      const h = c === width ? 0 : heights[c];
      while (stack.length > 0 && heights[stack[stack.length - 1]] >= h) {
        const top = stack.pop() as number;
        const left = stack.length > 0 ? stack[stack.length - 1] + 1 : 0;
        const area = heights[top] * (c - left);
        if (area > best.area) {
          best = { area, top: r - heights[top] + 1, left, bottom: r, right: c - 1 };
        }
      }
      stack.push(c);
    }
  });
  return [
    [best.top, best.left],
    [best.bottom, best.right],
  ];
}
