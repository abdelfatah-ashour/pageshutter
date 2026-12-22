export type CaptureErrorCode =
  | 'INVALID_OPTIONS'
  | 'BROWSER_NOT_FOUND'
  | 'BROWSER_LAUNCH_FAILED'
  | 'NAVIGATION_FAILED'
  | 'TIMEOUT'
  | 'BLOCKED_URL'
  | 'IMAGE_TOO_LARGE'
  | 'CAPTURE_FAILED';

/** Base class of every error this package throws. Check `code` to tell them apart. */
export class CaptureError extends Error {
  readonly code: CaptureErrorCode;
  constructor(code: CaptureErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export class InvalidOptionsError extends CaptureError {
  constructor(message: string) {
    super('INVALID_OPTIONS', message);
  }
}

export class BrowserNotFoundError extends CaptureError {
  constructor(message: string, options?: ErrorOptions) {
    super('BROWSER_NOT_FOUND', message, options);
  }
}

export class NavigationError extends CaptureError {
  constructor(message: string, options?: ErrorOptions) {
    super('NAVIGATION_FAILED', message, options);
  }
}

export class CaptureTimeoutError extends CaptureError {
  /** What the capture was doing when time ran out. */
  readonly step: string;
  constructor(step: string, timeout: number) {
    super('TIMEOUT', `Capture timed out after ${timeout} ms while ${step}.`);
    this.step = step;
  }
}

export class BlockedUrlError extends CaptureError {
  readonly url: string;
  constructor(url: string, reason: string) {
    super('BLOCKED_URL', `Blocked ${url}: ${reason}.`);
    this.url = url;
  }
}

export class ImageTooLargeError extends CaptureError {
  constructor(width: number, height: number, limit: number) {
    super(
      'IMAGE_TOO_LARGE',
      `The image would be ${width}x${height} pixels, but Chromium can only capture ${limit} pixels per side correctly. ` +
        'Lower `scale`, or capture part of the page with `clip` or `selector`.',
    );
  }
}
