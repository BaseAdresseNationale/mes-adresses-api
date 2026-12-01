import { createCanvas, loadImage } from 'canvas';

const BLASON_BUCKET_URL =
  'https://base-adresse-locale-prod-blasons-communes.s3.fr-par.scw.cloud';

export const getCommuneFlagUrl = async (
  codeCommune: string,
): Promise<string | null> => {
  if (!process.env.API_ANNUAIRE_DES_COLLECTIVITES) {
    return getCommuneFlagUrlFromBal(codeCommune);
  }

  const response = await fetch(
    `${process.env.API_ANNUAIRE_DES_COLLECTIVITES}/commune/logo/${codeCommune}`,
  );

  if (!response.ok) {
    return getCommuneFlagUrlFromBal(codeCommune);
  }

  const data = (await response.json()) as {
    logo: string | null;
    blason: string | null;
  };
  const url = data?.logo || data?.blason || null;

  if (!url) {
    return getCommuneFlagUrlFromBal(codeCommune);
  }

  return url;
};

export const getCommuneFlagUrlFromBal = async (
  codeCommune: string,
): Promise<string | null> => {
  const url = `${BLASON_BUCKET_URL}/${codeCommune}.svg`;

  const response = await fetch(url, {
    method: 'HEAD',
  });

  if (!response.ok) {
    return null;
  }

  return url;
};

type CommuneFlagBase64 = {
  dataUrl: string;
  metadata: { width: number; height: number };
};

// node-canvas exige width et height sur la balise <svg> : on les déduit du viewBox si absents
function ensureSvgDimensions(buffer: Buffer): Buffer {
  const head = buffer.toString('utf8', 0, Math.min(buffer.length, 4096));
  if (!/<svg[\s>]/i.test(head)) {
    return buffer;
  }

  const svg = buffer.toString('utf8');
  const tagMatch = svg.match(/<svg\b[^>]*>/i);
  if (!tagMatch) {
    return buffer;
  }

  const tag = tagMatch[0];
  const getAttr = (name: string): string | null =>
    tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] ??
    null;
  const isAbsolute = (value: string | null): boolean =>
    value !== null && /^\s*[\d.]+\s*(px|pt|pc|mm|cm|in)?\s*$/i.test(value);

  if (isAbsolute(getAttr('width')) && isAbsolute(getAttr('height'))) {
    return buffer;
  }

  const viewBox = getAttr('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const [width, height] =
    viewBox?.length === 4 && viewBox[2] > 0 && viewBox[3] > 0
      ? [viewBox[2], viewBox[3]]
      : [300, 150];

  const cleanedTag = tag
    .replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/<svg\b/i, `<svg width="${width}" height="${height}"`);

  return Buffer.from(svg.replace(tag, cleanedTag), 'utf8');
}

async function toPng(
  buffer: Buffer,
): Promise<{ pngBuffer: Buffer; width: number; height: number }> {
  const image = await loadImage(ensureSvgDimensions(buffer));
  const width = Math.round(image.width);
  const height = Math.round(image.height);
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);

  return { pngBuffer: canvas.toBuffer('image/png'), width, height };
}

export const getCommuneFlagBase64PNG = async (
  codeCommune: string,
): Promise<CommuneFlagBase64 | null> => {
  try {
    const communeFlagUrl = await getCommuneFlagUrl(codeCommune);

    if (!communeFlagUrl) {
      return null;
    }

    if (communeFlagUrl.startsWith('data:image/svg+xml;base64,')) {
      const base64Data = communeFlagUrl.replace(
        'data:image/svg+xml;base64,',
        '',
      );
      const svgBuffer = Buffer.from(base64Data, 'base64');
      const { pngBuffer, width, height } = await toPng(svgBuffer);

      return {
        dataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
        metadata: { width, height },
      };
    } else if (
      communeFlagUrl.startsWith('https://') ||
      communeFlagUrl.startsWith('http://')
    ) {
      const response = await fetch(communeFlagUrl);
      if (!response.ok) {
        console.error(
          `Erreur lors de la récupération du drapeau pour la commune ${codeCommune} à partir de l'URL ${communeFlagUrl}`,
          response.statusText,
        );
        return null;
      }
      const imageBuffer = Buffer.from(await response.arrayBuffer());
      const { pngBuffer, width, height } = await toPng(imageBuffer);

      return {
        dataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
        metadata: { width, height },
      };
    } else {
      return null;
    }
  } catch (err) {
    console.error(
      `Erreur lors de la récupération du drapeau pour la commune ${codeCommune}`,
      err,
    );
    return null;
  }
};
