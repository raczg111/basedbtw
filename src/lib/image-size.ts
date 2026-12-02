export function scaledImageSize(width: number, height: number, widthPercent: number, heightPercent: number) {
  return {
    width: Math.max(1, Math.round(width * widthPercent / 100)),
    height: Math.max(1, Math.round(height * heightPercent / 100)),
  };
}