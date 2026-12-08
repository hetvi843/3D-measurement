// ASC 3D Takeoff — the "no OCR engine could run" provider.
//
// This is not a mock and it does not pretend to read anything. It is the honest terminal state of
// the OCR registry: the page is a scan, every real engine was tried, none is available. It
// returns ZERO text blocks and a warning that says exactly that, so the pipeline degrades to
// geometry-only proposals and the UI can explain why nothing is named — instead of inventing text
// that a quantity surveyor might act on.

import { OcrProvider } from './OcrProvider.js';

export class NoOcrProvider extends OcrProvider {
  constructor(config, deps = {}) {
    super('none', config, deps);
  }

  // eslint-disable-next-line class-methods-use-this
  async isAvailable() {
    return true; // always "available" — it is the absence of an engine, not an engine
  }

  async recognize({ pageSize, pageNumber }) {
    return {
      engine: 'none',
      page: pageNumber ?? 1,
      width: pageSize?.width ?? 0,
      height: pageSize?.height ?? 0,
      coordinateSpace: 'page',
      blocks: [],
      durationMs: 0,
      warnings: [
        'This page is a scan and no OCR engine was available to read it, so no text was ' +
          'recovered. Boundaries can still be traced from the drawing, but they will not be named.',
      ],
    };
  }
}

export default NoOcrProvider;
