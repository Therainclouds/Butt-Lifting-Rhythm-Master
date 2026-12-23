export const patterns = [
  { name: '轻快单拍', lengths: [1], breathEvery: 13 },
  { name: '稳稳双拍', lengths: [2] },
  { name: '长短交替', lengths: [1, 1, 2] }
];

export function pickPattern(previous) {
  const choices = patterns.filter(pattern => pattern !== previous);
  return choices[Math.floor(Math.random() * choices.length)];
}
