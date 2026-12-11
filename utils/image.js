// utils/image.js
// Locate the currently selected Adobe Stock asset image and convert it to a
// Base64 data URL (resized so the longest edge <= 1024px, JPEG quality 0.82).

(function () {
  const MAX_EDGE = 1024;
  const JPEG_QUALITY = 0.82;

  // Candidate selectors for the "selected" asset container (do not rely on a
  // single class — Adobe DOM changes frequently). The grid option comes first so
  // "selected" always means the selected asset, never a nav tab that happens to
  // carry aria-selected="true" earlier in the document.
  const SELECTED_CONTAINER_SELECTORS = [
    '[role="option"][aria-selected="true"]',
    '[data-selected="true"]',
    '[aria-selected="true"]',
    '[data-testid*="selected" i]',
    '.is-selected',
    '.selected',
    '[aria-current="true"]',
    '.Mui-selected',
    '[data-state="selected"]',
    // Last resort: Adobe sometimes only marks the tile with a modifier class.
    // Kept at the end so it can never shadow a precise match above.
    '[class*="selected" i]',
  ];

  function usableUrl(img) {
    if (!img) return '';
    const url = img.currentSrc || img.src || img.getAttribute('data-src') || '';
    if (!url) return '';
    if (url.startsWith('data:image/svg+xml')) return '';
    if (url.includes('placeholder')) return '';
    return url;
  }

  // A container is only useful when it really holds the asset image; otherwise
  // the search would silently fall through to "a random big img on the page".
  function hasUsableImage(el) {
    if (!el || !el.querySelectorAll) return false;
    for (const sel of IMG_SELECTORS) {
      for (const img of el.querySelectorAll(sel)) {
        if (usableUrl(img)) return true;
      }
    }
    return false;
  }

  const IMG_SELECTORS = [
    'img[src]',
    'img[srcset]',
    'img[data-src]',
    'img',
    'picture img',
    'canvas',
  ];

  function pickSelectedContainer() {
    for (const sel of SELECTED_CONTAINER_SELECTORS) {
      const list = document.querySelectorAll(sel);
      for (const el of list) {
        if (hasUsableImage(el)) return el;
      }
    }
    // Fallback: the element currently focused / active within a grid.
    const active = document.activeElement;
    if (active && active.closest('[role="listitem"], [role="gridcell"], [role="option"], li, article, .asset, .card')) {
      return active.closest('[role="listitem"], [role="gridcell"], [role="option"], li, article, .asset, .card');
    }
    return null;
  }

  function findImageIn(scope) {
    // Prefer selected container first.
    const container = scope || pickSelectedContainer();
    const searchRoot = container || document;
    for (const sel of IMG_SELECTORS) {
      const imgs = searchRoot.querySelectorAll(sel);
      for (const img of imgs) {
        if (usableUrl(img)) return img;
      }
    }
    return null;
  }

  // Public: find the current asset image element.
  function findCurrentImage() {
    let img = findImageIn(null);
    if (!img) {
      // Last resort: any reasonably sized content image on the page.
      const all = Array.from(document.querySelectorAll('img[src]')).filter(
        (i) => i.naturalWidth > 80 && i.naturalHeight > 80
      );
      img = all[0] || null;
    }
    return img;
  }

  // Load an image element's pixels into a canvas. Supports src/currentSrc,
  // data URL, blob URL.
  function loadToCanvas(imgEl) {
    return new Promise((resolve, reject) => {
      const url = imgEl.currentSrc || imgEl.src || imgEl.getAttribute('data-src');
      if (!url) return reject(new Error('NO_SRC'));
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('LOAD_FAILED'));
      im.src = url;
    });
  }

  function resizeCanvas(im) {
    let { width, height } = im;
    if (width > MAX_EDGE || height > MAX_EDGE) {
      const ratio = Math.min(MAX_EDGE / width, MAX_EDGE / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(im, 0, 0, width, height);
    return canvas;
  }

  // Strictly the image inside the selected grid tile / selected asset container.
  // Unlike findCurrentImage(), this never falls back to "the first large image
  // on the page" — that fallback is what made a single regenerate有时闪到第一张.
  // Batch code keeps using findCurrentImage()/currentImageSrc() unchanged.
  function findSelectedImage() {
    const container = pickSelectedContainer();
    if (!container) return null;
    return findImageIn(container);
  }

  // Convert one already-resolved image element to a resized JPEG data URL.
  async function imageToBase64(img) {
    if (!img) throw new Error('NO_IMAGE');
    let im;
    try {
      im = await loadToCanvas(img);
    } catch (_) {
      // Try reading directly as a blob via fetch (handles blob: URLs).
      const url = img.currentSrc || img.src || img.getAttribute('data-src');
      if (url && url.startsWith('blob:')) {
        try {
          const blob = await (await fetch(url)).blob();
          const dataUrl = await blobToDataURL(blob);
          im = await loadDataUrlToImage(dataUrl);
        } catch (_) {
          throw new Error('READ_FAILED');
        }
      } else {
        throw new Error('READ_FAILED');
      }
    }
    return resizeCanvas(im).toDataURL('image/jpeg', JPEG_QUALITY);
  }

  // Public: convert the current asset image to a Base64 JPEG data URL.
  async function getCurrentImageBase64() {
    return imageToBase64(findCurrentImage());
  }

  // Snapshot for the SINGLE-asset path: source URL + base64 captured together.
  // Callers use this once at click time so Adobe repaints cannot swap the image
  // mid-generation or make the preview flash to another asset.
  async function getCurrentImageSnapshot() {
    const img = findSelectedImage();
    if (!img) throw new Error('NO_IMAGE');
    const src = usableUrl(img);
    const base64 = await imageToBase64(img);
    return { src, base64 };
  }

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('READ_FAILED'));
      reader.readAsDataURL(blob);
    });
  }

  function loadDataUrlToImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('LOAD_FAILED'));
      im.src = dataUrl;
    });
  }

  // Public: the URL of the image that would be captioned right now. Used by the
  // batch engine to prove that the detail view really switched to the tile it
  // clicked, instead of trusting the (often empty) title field.
  function currentImageSrc() {
    const img = findCurrentImage();
    if (!img) return '';
    return img.currentSrc || img.src || img.getAttribute('data-src') || '';
  }

  window.StockMetaImage = {
    findCurrentImage,
    findSelectedImage,
    getCurrentImageBase64,
    getCurrentImageSnapshot,
    currentImageSrc,
    MAX_EDGE,
    JPEG_QUALITY,
  };
})();
