// 生成「发现」tab 的图标：圆环 + 指南针菱形指针 + 中心点，输出 81x81 RGBA PNG。
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZE = 81;
const SS = 6;
const HI = SIZE * SS;

function crc32(buf) {
    let table = crc32.table;
    if (!table) {
        table = crc32.table = new Int32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) {
                c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            }
            table[i] = c;
        }
    }
    let crc = -1;
    for (let i = 0; i < buf.length; i++) {
        crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
    }
    return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const body = Buffer.concat([typeBuf, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (width * 4 + 1)] = 0;
        rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
    }
    const idat = zlib.deflateSync(raw, { level: 9 });
    return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function hex(h) {
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

function draw(color) {
    const [r, g, b] = hex(color);
    const mask = new Uint8Array(HI * HI);
    const cx = HI / 2;
    const cy = HI / 2;
    const scale = SS;
    const R = 26 * scale;
    const ringW = 5.2 * scale;
    const diaR = 15.5 * scale;
    const diaW = 5.2 * scale;
    const dotR = 3.4 * scale;

    for (let y = 0; y < HI; y++) {
        for (let x = 0; x < HI; x++) {
            const dx = x - cx + 0.5;
            const dy = y - cy + 0.5;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const dia = Math.abs(dx) + Math.abs(dy);
            let on = false;
            if (dist >= R - ringW / 2 && dist <= R + ringW / 2) {
                on = true; // 外圆环
            }
            if (dia >= diaR - diaW && dia <= diaR) {
                on = true; // 菱形指针
            }
            if (dist <= dotR) {
                on = true; // 中心点
            }
            mask[y * HI + x] = on ? 255 : 0;
        }
    }

    const out = Buffer.alloc(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            let sum = 0;
            for (let sy = 0; sy < SS; sy++) {
                for (let sx = 0; sx < SS; sx++) {
                    sum += mask[(y * SS + sy) * HI + (x * SS + sx)];
                }
            }
            const a = Math.round(sum / (SS * SS));
            const idx = (y * SIZE + x) * 4;
            out[idx] = r;
            out[idx + 1] = g;
            out[idx + 2] = b;
            out[idx + 3] = a;
        }
    }
    return encodePNG(SIZE, SIZE, out);
}

const dir = path.join(__dirname, '..', 'assets', 'tab');
fs.writeFileSync(path.join(dir, 'tab-discover.png'), draw('#8a94a6'));
fs.writeFileSync(path.join(dir, 'tab-discover-on.png'), draw('#635bff'));
console.log('done');
