import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  dragFilesLabel,
  dropZone,
  isFileDrag,
  leftWindow,
  nextDragDepth,
  shouldTakeDrop,
  shouldTakePaste,
  summarizeDragItems,
} from '../../web/src/lib/fileDrag.ts';

describe('isFileDrag', () => {
  test('OS file drags count', () => {
    assert.equal(isFileDrag(['Files']), true);
    assert.equal(isFileDrag(['text/uri-list', 'Files']), true);
  });

  test('tab, tree-row and text drags are ignored', () => {
    assert.equal(isFileDrag([]), false);
    assert.equal(isFileDrag(['text/plain']), false);
    assert.equal(isFileDrag(['application/x-lines-tab', 'text/plain']), false);
  });
});

describe('nextDragDepth', () => {
  test('nested enter/leave pairs keep the highlight until the last leave', () => {
    let d = 0;
    d = nextDragDepth(d, 'enter'); // window
    d = nextDragDepth(d, 'enter'); // child entered before parent left
    d = nextDragDepth(d, 'leave');
    assert.equal(d, 1);
    d = nextDragDepth(d, 'leave');
    assert.equal(d, 0);
  });

  test('never goes negative', () => {
    assert.equal(nextDragDepth(0, 'leave'), 0);
  });

  test('drop resets to 0', () => {
    assert.equal(nextDragDepth(3, 'drop'), 0);
  });
});

describe('shouldTakeDrop', () => {
  const ok = { defaultPrevented: false, inDialog: false, canAttach: true };

  test('takes a plain drop', () => {
    assert.equal(shouldTakeDrop(ok), true);
  });

  test('skips a drop another dropzone handled', () => {
    assert.equal(shouldTakeDrop({ ...ok, defaultPrevented: true }), false);
  });

  test('skips a drop inside a dialog', () => {
    assert.equal(shouldTakeDrop({ ...ok, inDialog: true }), false);
  });

  test('skips when the composer cannot attach', () => {
    assert.equal(shouldTakeDrop({ ...ok, canAttach: false }), false);
  });
});

describe('shouldTakePaste', () => {
  const image = { defaultPrevented: false, inReach: true, inTextField: false, hasFiles: true, hasText: false };

  test('takes an image, in a text field or not', () => {
    assert.equal(shouldTakePaste(image), true);
    assert.equal(shouldTakePaste({ ...image, inTextField: true }), true);
  });

  test('an image that comes with text is left to a text field', () => {
    assert.equal(shouldTakePaste({ ...image, hasText: true, inTextField: true }), false);
    assert.equal(shouldTakePaste({ ...image, hasText: true }), true);
  });

  test('skips a paste without files', () => {
    assert.equal(shouldTakePaste({ ...image, hasFiles: false, hasText: true }), false);
  });

  test('skips a paste already handled, or made out of reach', () => {
    assert.equal(shouldTakePaste({ ...image, defaultPrevented: true }), false);
    assert.equal(shouldTakePaste({ ...image, inReach: false }), false);
  });
});

describe('dropZone', () => {
  const base = { defaultPrevented: false, inDialog: false, canAttach: true, overTarget: false };

  test('window while elsewhere, target over the composer', () => {
    assert.equal(dropZone(base), 'window');
    assert.equal(dropZone({ ...base, overTarget: true }), 'target');
  });

  test('off wherever the drop would not attach', () => {
    assert.equal(dropZone({ ...base, defaultPrevented: true, overTarget: true }), 'off');
    assert.equal(dropZone({ ...base, inDialog: true }), 'off');
    assert.equal(dropZone({ ...base, canAttach: false, overTarget: true }), 'off');
  });
});

describe('summarizeDragItems / dragFilesLabel', () => {
  test('counts file items only', () => {
    const files = summarizeDragItems([
      { kind: 'file', type: 'image/png' },
      { kind: 'string', type: 'text/uri-list' },
      { kind: 'file', type: 'application/pdf' },
    ]);
    assert.deepEqual(files, { count: 2, images: false });
    assert.equal(dragFilesLabel(files), '2 files');
  });

  test('all images reads as images', () => {
    assert.equal(dragFilesLabel(summarizeDragItems([{ kind: 'file', type: 'image/jpeg' }])), '1 image');
    assert.equal(
      dragFilesLabel(
        summarizeDragItems([
          { kind: 'file', type: 'image/png' },
          { kind: 'file', type: 'image/webp' },
        ]),
      ),
      '2 images',
    );
  });

  test('a folder (no type) is a file', () => {
    assert.equal(dragFilesLabel(summarizeDragItems([{ kind: 'file', type: '' }])), '1 file');
  });

  test('unknown when the browser exposes no items', () => {
    assert.equal(summarizeDragItems([]), null);
    assert.equal(dragFilesLabel(null), null);
  });
});

describe('leftWindow', () => {
  const viewport = { width: 1000, height: 800 };

  test('moving to another element is not leaving', () => {
    assert.equal(leftWindow({ relatedTarget: {}, clientX: -5, clientY: 10 }, viewport), false);
  });

  test('a null relatedTarget inside the viewport is an element change (Safari)', () => {
    assert.equal(leftWindow({ relatedTarget: null, clientX: 400, clientY: 300 }, viewport), false);
  });

  test('outside the viewport, or the 0,0 Chromium reports, is leaving', () => {
    assert.equal(leftWindow({ relatedTarget: null, clientX: -1, clientY: 300 }, viewport), true);
    assert.equal(leftWindow({ relatedTarget: null, clientX: 400, clientY: 800 }, viewport), true);
    assert.equal(leftWindow({ relatedTarget: null, clientX: 1000, clientY: 300 }, viewport), true);
    assert.equal(leftWindow({ relatedTarget: null, clientX: 0, clientY: 0 }, viewport), true);
  });
});
