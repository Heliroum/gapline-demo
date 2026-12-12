// Small, local interface illustrations. The title and logo use the same four
// masks and colour tokens as the board. These canvases are decorative.
import { drawSymbol } from './board.js';
import { h } from './ui.js';

function canvas(cls, width, height, paint) {
  const image = h('canvas', { class: cls, width, height, 'aria-hidden': 'true' });
  paint(image.getContext('2d'));
  return image;
}

const types = ['A', 'C', 'G', 'T'];

export function logo() {
  return canvas('logo', 17, 17, g => {
    types.forEach((type, i) => drawSymbol(g, (i%2)*10, Math.floor(i/2)*10, 1, type, 0));
  });
}

export function crest() {
  return canvas('crest', 93, 9, g => {
    types.forEach((type, i) => drawSymbol(g, 25+i*12, 1, 1, type, 0));
    g.fillStyle = '#948bc9';
    g.fillRect(3,4,15,1);
    g.fillRect(75,4,15,1);
    g.fillStyle = '#fce2a6';
    for (const x of [1,91]) {
      g.fillRect(x-1,4,3,1);
      g.fillRect(x,3,1,3);
    }
  });
}

// Lettering on a nine-pixel grid, with an ice-blue bevel and an ink shadow.
export function wordmark() {
  const letters = [
    ['0111110','1111111','1100011','1100000','1101111','1100011','1100011','1111111','0111110'],
    ['0011100','0111110','1110111','1100011','1111111','1111111','1100011','1100011','1100011'],
    ['1111110','1111111','1100011','1100011','1111111','1111110','1100000','1100000','1100000'],
    ['110000','110000','110000','110000','110000','110000','110000','111111','111111'],
    ['1111','1111','0110','0110','0110','0110','0110','1111','1111'],
    ['1100011','1110011','1110011','1111011','1101111','1100111','1100111','1100011','1100011'],
    ['111111','111111','110000','110000','111110','110000','110000','111111','111111'],
  ];
  const pixels = [];
  let offset = 1;
  for (const letter of letters) {
    letter.forEach((row,y) => [...row].forEach((bit,x) => {
      if (bit === '1') pixels.push([offset + x, y + 1]);
    }));
    offset += letter[0].length + 1;
  }
  return canvas('wordmark', offset*2, 24, g => {
    g.fillStyle = '#12132f';
    for (const [x,y] of pixels) g.fillRect(x*2-1,y*2-1,4,6);
    for (const [x,y] of pixels) {
      g.fillStyle = '#8583c3';
      g.fillRect(x*2, y*2+2, 2, 2);
      g.fillStyle = y === 9 ? '#e3dcf6' : '#fff7e3';
      g.fillRect(x*2, y*2, 2, 2);
    }
  });
}

export function postStamp() {
  return canvas('stamp', 24, 21, g => {
    // Two overlapping prints with a tiny sun and two ridges.
    g.fillStyle = '#9389d9';
    g.fillRect(0, 0, 19, 15);
    g.fillStyle = '#282947';
    g.fillRect(2, 2, 15, 11);
    g.fillStyle = '#fff0cf';
    g.fillRect(4, 4, 20, 16);
    g.fillStyle = '#f39586';
    g.fillRect(6, 6, 16, 11);
    g.fillStyle = '#ffe586';
    g.fillRect(9, 8, 3, 3);
    for (let x=0;x<16;x++) {
      const peak = 8 - Math.abs(10-x);
      g.fillStyle = '#775396';
      g.fillRect(x+6, 17-peak, 1, Math.max(0,peak));
      const hill = 6 - Math.abs(4-x);
      g.fillStyle = '#343465';
      g.fillRect(x+6, 17-hill, 1, Math.max(0,hill));
    }
  });
}
