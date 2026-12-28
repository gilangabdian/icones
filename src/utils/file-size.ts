export function humanFileSize(size: number) {
  const units = ['B', 'kB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(Math.max(1, size)) / Math.log(1024)), units.length - 1)
  return `${(size / 1024 ** index).toFixed(2)} ${units[index]}`
}
