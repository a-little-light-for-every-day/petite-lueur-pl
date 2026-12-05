import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const homepage = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const first = homepage.indexOf('function plCampaignItemHtml(');
const last = homepage.indexOf('function plInfoCampaignCard(', first);
assert.ok(first > 0 && last > first, 'homepage item renderer found');

function render(product, options = {}) {
  const context = {
    activeMode: options.mode ?? 'formal',
    window: {PL_STATIC_HOSTED: false},
    plCatalogVerified: true,
    plExactVariantSources: () => null,
    storeMode: () => 'formal',
    plModeOriginalLink: () => 'https://www.neowing.co.jp/product/NEOGDS-1098444',
    esc: text => String(text).replaceAll('&', '&amp;').replaceAll('"', '&quot;'),
    plNeedsCartReview: p => p.shippingPending === true && p.manualReviewRequired === true,
    isOrderable: p => p.published === true && !options.closed && !options.expired && (!p.shippingPending || p.manualReviewRequired === true),
    plPublicCampaignOpen: () => !options.closed,
    deadlineExpired: () => Boolean(options.expired),
    money: n => 'NT$' + Number(n).toLocaleString('en-US'),
    encodeURIComponent,
    JSON,
    Number,
    String
  };
  vm.createContext(context);
  vm.runInContext(homepage.slice(first, last), context);
  return context.plCampaignItemHtml(product);
}

test('published shipping-pending model uses the shared cart', () => {
  const p = {
    id: 'model-1',
    title: '席娜＆美美 1/8 模型',
    code: 'NEOGDS-1098444',
    price: 7590,
    published: true,
    shippingPending: true,
    manualReviewRequired: true,
    soldOut: false
  };
  const html = render(p);
  assert.match(html, /運費待實算・人工審核申請/);
  assert.match(html, /加入購物車/);
  assert.match(html, /須人工審核 · 審核後付款/);
  assert.match(html, /data-pl-order="model-1"/);
  assert.doesNotMatch(html, /#cart=|先登記，不用付款/);
});

test('unapproved pending-shipping items cannot get an application link', () => {
  const html = render({id: 'model-2', title: '草稿模型', price: 7590, published: true, shippingPending: true, manualReviewRequired: false});
  assert.doesNotMatch(html, /加入購物車|#cart=/);
  assert.match(html, /詢問確認/);
});

test('closed, unpublished and sold-out products have no signup button', () => {
  const item = {id: 'model-3', price: 230, shippingPending: true, manualReviewRequired: true, published: true};
  for (const flags of [{published:false}, {soldOut:true}, {id:''}]) {
    const html = render({...item, ...flags});
    assert.doesNotMatch(html, /#cart=|data-pl-order=/);
  }
  for (const options of [{closed:true}, {expired:true}, {mode:'news'}])
    assert.doesNotMatch(render(item, options), /#cart=|data-pl-order=/);
});
