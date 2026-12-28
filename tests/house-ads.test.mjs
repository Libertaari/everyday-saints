import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const script = readFileSync(new URL('shared/shared-v12.js', root), 'utf8');
const css = readFileSync(new URL('shared/shared.css', root), 'utf8');
class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.classes = new Set(); this.classList = { add: name => this.classes.add(name) }; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  querySelector(selector) { return this.children.find(child => '.' + child.className === selector); }
}
function run(ids = ['ad-bottom', 'ad-right']) {
  const slots = Object.fromEntries(ids.map(id => [id, new Element('div')]));
  const context = vm.createContext({
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById: id => slots[id],
      createElement: tag => new Element(tag)
    },
    console,
    // Accidentally reaching navigation or another remote dependency would fail.
    fetch() { throw new Error('Network must not be used for house ads'); }
  });
  vm.runInContext(script, context);
  vm.runInContext('initializeHouseAds()', context);
  return { slots, context };
}
test('both existing slots receive only one direct, safely linked ad', () => {
  const {slots,context}=run();
  vm.runInContext('initializeHouseAds()', context);
  for (const slot of Object.values(slots)) {
    assert.equal(slot.children.length, 1);
    assert.ok(slot.classes.has('es-house-ad-slot'));
    const [anchor]=slot.children;
    assert.equal(anchor.tag,'a');
    assert.equal(anchor.href,'https://searchme.games/');
    assert.equal(anchor.target,'_blank');
    assert.equal(anchor.rel,'noopener noreferrer');
    assert.equal(anchor.referrerPolicy,'no-referrer');
    assert.match(anchor.attributes['aria-label'], /SearchMe\.games/);
    assert.equal(anchor.children[0].children[1].tag,'img');
  }
});
test('media source selection agrees with the existing mobile and landscape rules', () => {
  const {slots}=run();
  const [bottomMobile,bottomDesktop]=slots['ad-bottom'].children[0].children[0].children;
  const [sideMobile,sideDesktop]=slots['ad-right'].children[0].children[0].children;
  assert.equal(bottomMobile.media,'(max-width: 700px), (max-width: 900px) and (orientation: landscape)');
  assert.equal(sideMobile.media,'(max-width: 900px) and (orientation: landscape)');
  const assets=[
    [bottomMobile.srcset,640,100], [bottomDesktop.src,1456,180],
    [sideMobile.srcset,180,500], [sideDesktop.src,320,1200]
  ];
  for(const [path,width,height] of assets) {
    const bytes=readFileSync(new URL(path.slice(1),root));
    assert.equal(bytes.toString('hex',0,8),'89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16),width);
    assert.equal(bytes.readUInt32BE(20),height);
  }
});
test('missing slots do not interfere with other shared page functionality',()=>{
  assert.doesNotThrow(()=>run([]));
  assert.doesNotThrow(()=>run(['ad-bottom']));
  assert.doesNotThrow(()=>run(['ad-right']));
});
test('ads retain proportions and fit between navigation and footer banner',()=>{
  assert.match(css,/object-fit:\s*contain/);
  assert.match(css,/100dvh - 321px/);
  assert.match(css,/100dvh - 179px/);
  assert.match(css,/#feed \.in-feed-ad\s*\{\s*display:\s*none/);
});
