(function() {
  const winUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  try { Object.defineProperty(navigator, 'userAgent', { get: () => winUA }); } catch(e){}
  try { Object.defineProperty(navigator, 'platform', { get: () => 'Win32' }); } catch(e){}
  try { Object.defineProperty(navigator, 'appVersion', { get: () => winUA.replace('Mozilla/','') }); } catch(e){}
  try { Object.defineProperty(navigator, 'vendor', { get: () => 'Google Inc.' }); } catch(e){}
  try { Object.defineProperty(navigator, 'webdriver', { get: () => false }); } catch(e){}
  try { Object.defineProperty(navigator, 'languages', { get: () => ['en-US','en'] }); } catch(e){}
  try { Object.defineProperty(navigator, 'plugins', { get: () => [1,2,3,4,5] }); } catch(e){}
  try {
    if (navigator.userAgentData) {
      const orig = navigator.userAgentData;
      Object.defineProperty(navigator, 'userAgentData', {
        get: () => ({
          brands: [{brand:'Google Chrome',version:'131'},{brand:'Chromium',version:'131'},{brand:'Not_A Brand',version:'24'}],
          mobile: false,
          platform: 'Windows',
          getHighEntropyValues: (hints) => Promise.resolve({
            architecture: 'x86', bitness: '64', brands: [{brand:'Google Chrome',version:'131'},{brand:'Chromium',version:'131'},{brand:'Not_A Brand',version:'24'}],
            fullVersionList: [{brand:'Google Chrome',version:'131.0.6778.86'},{brand:'Chromium',version:'131.0.6778.86'},{brand:'Not_A Brand',version:'24.0.0.0'}],
            mobile: false, model: '', platform: 'Windows', platformVersion: '10.0.0', uaFullVersion: '131.0.6778.86', wow64: false
          })
        })
      });
    }
  } catch(e){}
  // Spoof WebGPU adapter
  try {
    if (navigator.gpu) {
      const origRequestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
      navigator.gpu.requestAdapter = async (options) => {
        const adapter = await origRequestAdapter(options);
        if (adapter) {
          const origInfo = adapter.info || {};
          Object.defineProperty(adapter, 'info', { get: () => ({
            vendor: 'nvidia', architecture: 'ampere', device: 'nvidia geforce rtx 3060', description: 'NVIDIA GeForce RTX 3060'
          }) });
        }
        return adapter;
      };
    }
  } catch(e){}
})();