// Known topics follow the reference map; other names receive distinct colours within each view until the palette fills.
const families = [
  ['odom odometry joint_state imu', '#257de0', '#69adff'],
  ['cmd_vel', '#f47230', '#ff9860'],
  ['world_observations', '#00a888', '#36d7b1'],
  ['hardware_file_request hardware_file_response', '#d49400', '#f2bd46'],
  ['color_image camera_info', '#dc6199', '#f694c0'],
  ['lidar pointcloud', '#008a17', '#50ce68'],
  ['tf tf_static', '#6a4ce2', '#ad99ff'],
  ['world_actions', '#ec4647', '#ff8585'],
];
const topics = new Map(families.flatMap(([names, ...colors]) => names.split(' ').map(name => [name, colors])));
const palette = families.map(([, ...colors]) => colors).concat([
  ['#008aa6', '#52cbdc'], ['#b36329', '#e8ad76'], ['#a548bd', '#dc97ec'], ['#6e8426', '#bbd77b'],
]);

const key = signal => JSON.stringify([signal.kind, signal.name || signal.topic || signal.label]);

export function signalColors(signals, dark = false) {
  const assigned = new Map(), used = new Set();
  const unique = new Map(signals.map(signal => [key(signal), signal]));
  for (const [id, signal] of unique) {
    const colors = topics.get(signal.topic?.split('/').at(-1));
    if (colors) {assigned.set(id, colors[Number(dark)]); used.add(colors[Number(dark)]);}
  }
  for (const id of [...unique.keys()].sort()) {
    if (assigned.has(id)) continue;
    let hash = 0;
    for (const char of id) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
    let index = hash % palette.length;
    for (let offset = 0; offset < palette.length && used.has(palette[index][Number(dark)]); offset++) index = (index + 1) % palette.length;
    const color = palette[index][Number(dark)];
    assigned.set(id, color); used.add(color);
  }
  return signal => assigned.get(key(signal));
}
