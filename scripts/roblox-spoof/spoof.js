(function() {
  try {
    Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
  } catch (e) {}
  try {
    if (navigator.userAgentData) {
      const orig = navigator.userAgentData;
      Object.defineProperty(navigator, 'userAgentData', {
        get: () => ({
          brands: orig.brands,
          mobile: false,
          platform: 'Windows',
          getHighEntropyValues: (hints) => orig.getHighEntropyValues(hints).then(v => ({...v, platform: 'Windows', platformVersion: '10.0.0'}))
        })
      });
    }
  } catch (e) {}
})();