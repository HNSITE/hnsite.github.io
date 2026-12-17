// 사진은 Storage 없이 Firestore 문서 안에 data URL로 저장합니다.
// 문서 하나는 1MiB까지라 base64(약 4/3배)를 고려해 작게 압축합니다.

// Active bingo image compression policy.
export const BINGO_IMAGE_POLICY = Object.freeze({
  maxStoredBytes: 600 * 1024,
  maxSourceBytes: 25 * 1024 * 1024,
  targetBytes: 300 * 1024,
  maxWidth: 1280,
  maxHeight: 1280,
  outputType: "image/webp"
});

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("이미지를 읽을 수 없습니다."));
    };
    image.src = url;
  });
}

function encodeCanvas(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("이미지 압축에 실패했습니다."));
    }, type, quality);
  });
}

// webp를 만들지 못하는 브라우저는 PNG를 돌려주므로 JPEG로 다시 만듭니다.
async function canvasToBlob(canvas, type, quality) {
  const blob = await encodeCanvas(canvas, type, quality);
  return blob.type === type ? blob : encodeCanvas(canvas, "image/jpeg", quality);
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("이미지를 읽을 수 없습니다."));
    reader.readAsDataURL(blob);
  });
}

export async function compressBingoImage(file) {
  if (!file?.type?.startsWith("image/")) {
    throw new Error("이미지 파일만 선택할 수 있습니다.");
  }

  if (file.size > BINGO_IMAGE_POLICY.maxSourceBytes) {
    throw new Error("원본 사진은 25MB 이하만 선택할 수 있습니다.");
  }

  const image = await loadImage(file);
  const scale = Math.min(
    1,
    BINGO_IMAGE_POLICY.maxWidth / image.naturalWidth,
    BINGO_IMAGE_POLICY.maxHeight / image.naturalHeight
  );

  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(image, 0, 0, width, height);

  let quality = 0.86;
  let blob = await canvasToBlob(canvas, BINGO_IMAGE_POLICY.outputType, quality);

  while (blob.size > BINGO_IMAGE_POLICY.targetBytes && quality > 0.42) {
    quality -= 0.08;
    blob = await canvasToBlob(canvas, BINGO_IMAGE_POLICY.outputType, quality);
  }

  if (blob.size > BINGO_IMAGE_POLICY.maxStoredBytes) {
    throw new Error("압축 후에도 600KB를 넘습니다. 더 작은 사진을 선택해주세요.");
  }

  return blob;
}


// Channel profile image policy.
export const CHANNEL_PROFILE_IMAGE_POLICY = Object.freeze({
  maxStoredBytes: 150 * 1024,
  maxSourceBytes: 15 * 1024 * 1024,
  targetBytes: 60 * 1024,
  maxSize: 400,
  outputType: "image/webp"
});

export async function compressChannelProfileImage(file) {
  if (!file?.type?.startsWith("image/")) {
    throw new Error("이미지 파일만 선택할 수 있습니다.");
  }

  if (file.size > CHANNEL_PROFILE_IMAGE_POLICY.maxSourceBytes) {
    throw new Error("원본 사진은 15MB 이하만 선택할 수 있습니다.");
  }

  const image = await loadImage(file);
  const sourceSize = Math.min(image.naturalWidth, image.naturalHeight);
  const sourceX = Math.max(0, Math.floor((image.naturalWidth - sourceSize) / 2));
  const sourceY = Math.max(0, Math.floor((image.naturalHeight - sourceSize) / 2));
  const outputSize = Math.max(1, Math.min(CHANNEL_PROFILE_IMAGE_POLICY.maxSize, sourceSize));

  const canvas = document.createElement("canvas");
  canvas.width = outputSize;
  canvas.height = outputSize;
  canvas.getContext("2d").drawImage(
    image,
    sourceX,
    sourceY,
    sourceSize,
    sourceSize,
    0,
    0,
    outputSize,
    outputSize
  );

  let quality = 0.86;
  let blob = await canvasToBlob(canvas, CHANNEL_PROFILE_IMAGE_POLICY.outputType, quality);

  while (blob.size > CHANNEL_PROFILE_IMAGE_POLICY.targetBytes && quality > 0.42) {
    quality -= 0.08;
    blob = await canvasToBlob(canvas, CHANNEL_PROFILE_IMAGE_POLICY.outputType, quality);
  }

  if (blob.size > CHANNEL_PROFILE_IMAGE_POLICY.maxStoredBytes) {
    throw new Error("압축 후에도 150KB를 넘습니다. 더 작은 사진을 선택해주세요.");
  }

  return blob;
}
