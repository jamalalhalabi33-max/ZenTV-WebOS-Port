import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import webosChrome68Postcss from './scripts/webosChrome68Postcss.js';

export default {
  plugins: [
    tailwindcss(),
    autoprefixer({
      overrideBrowserslist: ['Chrome >= 60'],
    }),
    webosChrome68Postcss(),
  ],
};
