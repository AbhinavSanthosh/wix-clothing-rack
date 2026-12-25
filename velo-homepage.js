/**
 * Wix Velo page code for the 3D Clothing Rack Custom Element.
 *
 * Place this in your Wix page's Page Code panel (Velo by Wix).
 * Assumes:
 *   - A Custom Element component on the page with the ID #rackElement.
 *   - The custom element JS file is uploaded to your site's Public folder and
 *     registered in the Custom Element settings.
 */

import wixLocation from 'wix-location';
import wixData from 'wix-data';

$w.onReady(function () {
  loadRackProducts();

  $w('#rackElement').on('garmentClicked', (event) => {
    const url = event.detail && event.detail.url;
    if (url) {
      wixLocation.to(url);
    }
  });
});

/**
 * Loads featured products and pushes them into the custom element.
 *
 * Option A: Query Wix Stores / Products collection.
 * Option B: Query a custom "FeaturedRack" collection (see commented block below).
 */
async function loadRackProducts() {
  try {
    // Option A: Pull from Wix Stores products.
    const result = await wixData
      .query('Stores/Products')
      .eq('visible', true)
      .limit(10)
      .find();

    const products = result.items.map((item) => ({
      id: item._id,
      garmentType: inferGarmentType(item.name, item.description),
      textureUrl: item.mainMedia || '',
      productUrl: item.productPageUrl || `/product-page/${item.slug}`
    }));

    // Option B: Use a custom collection named "FeaturedRack" with matching fields.
    // const result = await wixData.query('FeaturedRack').limit(10).find();
    // const products = result.items.map((item) => ({
    //   id: item._id,
    //   garmentType: item.garmentType,
    //   textureUrl: item.textureUrl,
    //   productUrl: item.productUrl
    // }));

    $w('#rackElement').setAttribute('data-products', JSON.stringify(products));
  } catch (err) {
    console.error('[Velo] Failed to load rack products:', err);
  }
}

/**
 * Naive garment-type inference from product text.
 * Replace with explicit collection fields for production.
 */
function inferGarmentType(name = '', description = '') {
  const text = `${name} ${description}`.toLowerCase();
  if (text.includes('hoodie') || text.includes('hooded')) return 'hoodie';
  if (text.includes('oversized') || text.includes('boxy') || text.includes('baggy')) {
    return 'oversized-tee';
  }
  return 'tee';
}
