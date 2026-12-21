// utils/solveCaptchaClient.js
import { bitmaps } from "./bitmaps";
import sharp from "sharp";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

type Matrix = number[][];
type Vector = number[];

/**
 * Which pixel decoder to use.
 *
 * "js" (default): jpeg-js/pngjs - pure JS, no native image pipeline, the
 * lowest footprint. "sharp": libvips - bit-exact with libjpeg-turbo, useful
 * as a live fallback if the JS decoder ever misreads a captcha format.
 *
 * Read per call from CAPTCHA_DECODER so a deployment can flip it by changing
 * the env var and restarting, with no code change.
 */
function useSharpDecoder(): boolean {
    return (process.env.CAPTCHA_DECODER || "js").toLowerCase() === "sharp";
}

async function decodePixels(base64: string): Promise<Uint8Array> {
    const encoded = base64.replace(/^data:[^,]*,/, "");
    const buffer = Buffer.from(encoded, "base64");

    if (useSharpDecoder()) {
        const { data } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return data;
    }

    const mime = /^data:([^;,]+)/.exec(base64)?.[1] ?? "image/jpeg";
    return mime.includes("png")
        ? PNG.sync.read(buffer).data
        : jpeg.decode(buffer, { useTArray: true }).data;
}

// Dense layer, flattened once at module load: the weights never change, and a
// nested-array matrix multiply allocated a fresh result per character.
const BIASES = Float32Array.from(bitmaps.biases as Vector);
const OUT = BIASES.length;
const WEIGHT_ROWS = bitmaps.weights as Matrix;
const IN = WEIGHT_ROWS.length;
const WEIGHTS = new Float32Array(IN * OUT);
for (let i = 0; i < IN; i++) {
    const row = WEIGHT_ROWS[i]!;
    for (let j = 0; j < OUT; j++) WEIGHTS[i * OUT + j] = row[j] ?? 0;
}

const input = new Float32Array(IN);
const logits = new Float32Array(OUT);

function getImageBlocks(pixelData: Uint8Array | Uint8ClampedArray): Matrix[] {
    const saturate: Vector = new Array(pixelData.length / 4);
    for (let i = 0; i < pixelData.length; i += 4) {
        const r = pixelData[i]!, g = pixelData[i + 1]!, b = pixelData[i + 2]!;
        const min = Math.min(r, g, b);
        const max = Math.max(r, g, b);
        saturate[i / 4] = max === 0 ? 0 : Math.round(((max - min) * 255) / max);
    }

    const img: Matrix = Array.from({ length: 40 }, () => Array(200).fill(0));
    for (let i = 0; i < 40; i++) {
        for (let j = 0; j < 200; j++) {
            img[i]![j] = saturate[i * 200 + j] ?? 0;
        }
    }

    const blocks: Matrix[] = new Array(6);
    for (let i = 0; i < 6; i++) {
        const x1 = (i + 1) * 25 + 2;
        const y1 = 7 + 5 * (i % 2) + 1;
        const x2 = (i + 2) * 25 + 1;
        const y2 = 35 - 5 * ((i + 1) % 2);
        blocks[i] = img.slice(y1, y2).map(row => row.slice(x1, x2));
    }
    return blocks;
}

function binarizeImage(charImg: Matrix): Matrix {
    let avg = 0;
    charImg.forEach(row => row.forEach(pixel => (avg += pixel)));
    avg /= charImg.length * (charImg[0] || []).length;
    const bits: Matrix = new Array(charImg.length);
    for (let i = 0; i < charImg.length; i++) {
        bits[i] = new Array((charImg[0] || []).length);
        for (let j = 0; j < (charImg[0] || []).length; j++) {
            bits[i]![j] = (charImg[i]![j] || 0) > avg ? 1 : 0;
        }
    }
    return bits;
}

export async function solveCaptcha(base64: string): Promise<string> {
    const LABEL_TEXT = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    // Only the RGBA pixels are needed; the decoder is selected at runtime.
    const pixels = await decodePixels(base64);

    const charBlocks = getImageBlocks(pixels);

    let result = "";
    for (const block of charBlocks) {
        const flat = binarizeImage(block).flat();

        // logits = biases + flat . weights, in the same k-ascending order as
        // the original matrix multiply so the result is numerically identical.
        logits.set(BIASES);
        for (let i = 0; i < IN; i++) {
            const v = flat[i] ?? 0;
            input[i] = v;
            if (!v) continue;
            const off = i * OUT;
            for (let j = 0; j < OUT; j++) logits[j] += v * WEIGHTS[off + j];
        }

        let sum = 0;
        for (let j = 0; j < OUT; j++) {
            const e = Math.exp(logits[j]);
            logits[j] = e;
            sum += e;
        }
        let best = 0;
        let bestP = -1;
        for (let j = 0; j < OUT; j++) {
            const p = logits[j] / sum;
            if (p > bestP) { bestP = p; best = j; }
        }
        result += LABEL_TEXT[best];
    }

    return result;
}
