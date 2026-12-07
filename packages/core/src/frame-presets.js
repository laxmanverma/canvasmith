/* Device and slide sizes for new frames, grouped as both shells list them: [name, width, height]. */
export const FRAME_PRESETS = [
  ['Custom', [['16:9 Standard', 1920, 1080], ['1:1 Square', 1080, 1080], ['9:16 Story', 1080, 1920], ['4:5 Portrait', 1080, 1350]]],
  ['Phone', [['iPhone 16', 393, 852], ['iPhone 16 Pro', 402, 874], ['iPhone 16 Pro Max', 440, 956], ['iPhone 16 Plus', 430, 932],
    ['Android Compact', 412, 917], ['Android Medium', 700, 840]]],
  ['Tablet', [['Android Expanded', 1280, 800], ['Surface Pro 8', 1440, 960], ['iPad mini 8.3', 744, 1133], ['iPad Pro 11"', 834, 1194],
    ['iPad Pro 12.9"', 1024, 1366]]],
  ['Desktop', [['MacBook Air', 1280, 832], ['MacBook Pro 14"', 1512, 982], ['MacBook Pro 16"', 1728, 1117], ['Desktop', 1440, 1024],
    ['Wireframes', 1440, 1024], ['TV', 1280, 720]]],
  ['Presentation', [['Slide 16:9', 1920, 1080], ['Slide 4:3', 1024, 768]]],
];

/* The name a frame takes when a preset is applied to it. A name the person typed is kept; an automatic
   one ("Frame 2", or an earlier preset's) becomes the preset's, numbered if another frame has it. */
export function frameNameFor(preset, current, others) {
  const auto = current.replace(/ \d+$/, '');
  const isAuto = auto === 'Frame' || FRAME_PRESETS.some(([, items]) => items.some(([n]) => n === current || n === auto));
  if (!isAuto) return current;
  let name = preset, n = 1;
  while (others.includes(name)) name = `${preset} ${++n}`;
  return name;
}
