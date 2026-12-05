import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 하이브리드 앱(안드로이드/iOS) 설정.
 *   npm run build
 *   npx cap add android   (또는 ios)
 *   npx cap sync
 * 웹 빌드 산출물(dist)을 그대로 네이티브 셸에 넣는다.
 */
const config: CapacitorConfig = {
  appId: 'app.simpleledger',
  appName: '초심플 가계부',
  webDir: 'dist',
  bundledWebRuntime: false,
  backgroundColor: '#0A0B0D',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0A0B0D',
    allowMixedContent: false,
  },
  ios: {
    backgroundColor: '#0A0B0D',
    contentInset: 'always',
  },
};

export default config;
