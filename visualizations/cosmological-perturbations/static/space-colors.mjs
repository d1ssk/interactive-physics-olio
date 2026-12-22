// Perceptual palettes sampled from Matplotlib, as in the original real-space lab.
const hex = {
  viridis:
    "44015446075a470d6047136548186a481d6f482374482878472d7b46327e453781443b844240864045883e49893d4e8a3a538b38588c365c8d34608d32648e31688e2f6c8e2d708e2c738e2a778e297b8e277f8e26828e24868e238a8d218e8d20928c1f968b1f9a8a1f9e891fa18721a58523a98326ad812ab07f2fb47c35b7793bbb7542be714ac16d52c5695ac86465cb5e6ece5877d15381d34d8bd64695d840a0da39aadc32b5de2bc0df25cae11fd5e21adfe318eae51af4e61efde725",
  cividis:
    "00224e00255400285b002b62002e6a0030700533711235701a386f213b6e273e6e2d416d32436d36466c3b496c3f4c6c444f6c48526c4c556c50576c545a6d575d6d5b606e5e636f62656f656870696b716c6e727071737374757777767a7a787e7d788280798683798a86788e8978928c78958f779992779d9576a19975a59c74a99f73ada272b1a570b6a96fbaac6dbfb06bc3b369c7b767ccba64d0be62d4c15fd9c55cddc858e1cc55e6d051ead34cefd748f3db42f8df3cfde334fee838",
  magma:
    "00000402010903031206051a0a08220e0b2b130d34180f3d1d114722115029115a2f116336106b3d0f71440f764a107952137c59157e5f187f651a806b1d81721f817822817e24828426818b2981912b81982d809e2f7fa5317eab337cb2357bba3878c03a76c73d73cd4071d3436ed9466bdf4a68e44f64e95462ed5a5ff1605df4675cf66e5cf8765cfa7d5efb8560fc8e64fd9668fe9d6cfea571feac76feb47bfebb81fec287feca8dfed194fed89afde0a1fde7a9fceeb0fcf6b8fcfdbf",
  plasma:
    "0d088719068c2206902a059331059738049a3f049c46039f4c02a15302a35901a56001a66600a76c00a87201a87801a88004a88606a68b0aa5910ea39613a19c179ea11b9ba62098ab2494b02991b42e8db83289bd3786c13b82c5407ec9447acd4a76d14e72d5536fd8576bdb5c68de6164e26561e56a5de76f5aea7457ed7953ef7e50f1834cf48849f68d45f79342f99a3efb9f3afca537fdab33fdb130feb72dfebd2afdc328fdca26fcd025fbd724f9dd25f7e425f5eb27f2f227f0f921",
};
const cache = new Map();
export function sliceColors(name) {
  if (cache.has(name)) return cache.get(name);
  const stops = name === "div" ? ["285b8b", "f6f3ec", "ad462c"] : hex[name].match(/.{6}/g);
  const rgb = stops.map((v) => [0, 2, 4].map((j) => parseInt(v.slice(j, j + 2), 16)));
  const palette = Array.from({ length: 2049 }, (_, i) => {
    const f = (i / 2048) * (rgb.length - 1),
      j = Math.min(rgb.length - 2, Math.floor(f));
    return rgb[j].map((v, k) => Math.round(v + (rgb[j + 1][k] - v) * (f - j)));
  });
  const stops3d = stops.map((s, i) => [i / (stops.length - 1), "#" + s]);
  const result = {
    palette,
    stops3d,
    gradient: "linear-gradient(to right," + stops.map((s) => "#" + s).join(",") + ")",
  };
  cache.set(name, result);
  return result;
}
