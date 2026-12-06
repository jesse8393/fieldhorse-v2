// mobile/app/index.tsx
//
// Fieldhorse on the phone: the live web app in a WebView, so every screen
// the web app has is here on day one and changes ship with every web
// deploy. Around it, the parts a browser tab cannot do well:
// * push notifications through Apple and Google (lib/nativePush.ts),
// * PDFs and exports through the share sheet (lib/saveFile.ts), and a
//   customer link through the same sheet (Share link on a quote or invoice),
// * other web sites in the in-app browser, and phone, text, mail and map
//   links in their own apps (lib/shell.ts routeNavigation),
// * a status bar whose clock is light or dark to suit the page under it,
//   not the phone's Light or Dark setting (lib/shell.ts statusBarStyle),
// * a tapped notification opens its record,
// * a pull at the top that refreshes the data on screen: the page does it
//   (the WebView's own pull would reload the whole app),
// * text that follows the phone's text size (lib/shell.ts textZoomFor and
//   pageTextScale),
// * a No signal screen with Try again when the first load cannot reach the
//   site, the hardware Back button on Android, and a reload if the system
//   ends the page's process,
// * on an iPhone, a WebView kept to the web app's own site (an app bound
//   site, lib/shell.ts appBoundDomains), the only kind whose service
//   worker WebKit runs, so the app opens with no signal from what the
//   worker kept, the way the web app does in Safari.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Linking, Platform, Pressable, Share, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview'
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'
import * as Notifications from 'expo-notifications'
import * as SplashScreen from 'expo-splash-screen'
import * as WebBrowser from 'expo-web-browser'
import Constants from 'expo-constants'
import { StatusBar } from 'expo-status-bar'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { registerForPush } from '../lib/nativePush'
import { saveAndShare } from '../lib/saveFile'
import {
  CLEAR_BOOT_PAINT,
  SHELL_FEATURES,
  SPLASH_AFTER_LOAD_MS,
  SPLASH_COLOR,
  SPLASH_GUARD_MS,
  WEB_APP_URL,
  WEB_VIEW_BEHAVIOR,
  appBoundDomains,
  bootstrapScript,
  deliverScript,
  limitsToAppBoundDomains,
  notificationPath,
  pageInsets,
  pageTextScale,
  parseWebMessage,
  routeNavigation,
  shareContent,
  statusBarStyle,
  textZoomFor,
} from '../lib/shell'

const PLATFORM = Platform.OS === 'android' ? 'android' : 'ios'
const VERSION = Constants.expoConfig?.version ?? '1.0.0'
const INK = SPLASH_COLOR
// WKAppBoundDomains from app.json, as this build was made with it.
const APP_BOUND = limitsToAppBoundDomains(WEB_APP_URL, appBoundDomains(Constants.expoConfig))

function openOutside(url: string) {
  const where = routeNavigation(url)
  if (where === 'browser') void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => {}))
  else if (where === 'system') {
    // A map link is a web address too: if no app takes it, the in-app
    // browser still shows the map instead of nothing happening.
    void Linking.openURL(url).catch(() => {
      if (url.startsWith('https://')) void WebBrowser.openBrowserAsync(url).catch(() => {})
    })
  }
}

export default function Shell() {
  const web = useRef<WebView>(null)
  const canGoBack = useRef(false)
  const loaded = useRef(false)
  const pendingPath = useRef<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [source, setSource] = useState({ uri: WEB_APP_URL })
  // What the page says is under the status bar; null until it has spoken.
  const [pageTop, setPageTop] = useState<'dark' | 'light' | null>(null)

  const send = useCallback((detail: unknown) => {
    web.current?.injectJavaScript(deliverScript(detail))
  }, [])

  // The phone's text size. On Android the WebView zooms its own text; on
  // an iPhone the page is told the scale and grows its text itself.
  const { fontScale } = useWindowDimensions()
  const textScale = pageTextScale(PLATFORM, fontScale)

  // The status bar and the system buttons. The app draws behind them on
  // Android, and the page is told their real sizes in case its WebView
  // reports no safe areas (lib/shell.ts pageInsets).
  const { top, right, bottom, left } = useSafeAreaInsets()
  const insets = useMemo(() => pageInsets(PLATFORM, { top, right, bottom, left }), [top, right, bottom, left])

  // What the page is told before it loads. It is also what a later reload
  // starts from, so it follows the phone's settings.
  const bootstrap = useMemo(
    () => bootstrapScript({ platform: PLATFORM, version: VERSION, features: [...SHELL_FEATURES], textScale, insets }),
    [textScale, insets],
  )

  // A change of either while the app is open reaches the page at once.
  useEffect(() => {
    if (textScale !== undefined && loaded.current) send({ type: 'text:scale', scale: textScale })
  }, [textScale, send])
  useEffect(() => {
    if (insets && loaded.current) send({ type: 'insets', ...insets })
  }, [insets, send])

  // One loading sequence: the splash stays until the page says its first
  // real screen has painted ('ready'), so there is no white page and no
  // second logo screen in between. It never outstays a slow start: it
  // leaves a while after the load if the page has not spoken, and at the
  // guard whatever happens (lib/shell.ts).
  const lateSplash = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hideSplash = useCallback(() => {
    if (lateSplash.current) clearTimeout(lateSplash.current)
    lateSplash.current = null
    // The splash colour painted behind the page has done its job.
    web.current?.injectJavaScript(CLEAR_BOOT_PAINT)
    void SplashScreen.hideAsync().catch(() => {})
  }, [])

  useEffect(() => {
    const t = setTimeout(hideSplash, SPLASH_GUARD_MS)
    return () => {
      clearTimeout(t)
      if (lateSplash.current) clearTimeout(lateSplash.current)
    }
  }, [hideSplash])

  // A tapped notification opens its record: in place once the page is up,
  // or as the first page on a cold start.
  const openPath = useCallback((path: string | null) => {
    if (!path) return
    if (loaded.current) send({ type: 'navigate', path })
    else {
      pendingPath.current = path
      setSource({ uri: `${WEB_APP_URL}${path}` })
    }
  }, [send])

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      openPath(notificationPath(response.notification.request.content.data))
    })
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) openPath(notificationPath(response.notification.request.content.data))
    }).catch(() => {})
    return () => sub.remove()
  }, [openPath])

  // Android Back walks back through the web app before leaving it.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack.current) {
        web.current?.goBack()
        return true
      }
      return false
    })
    return () => sub.remove()
  }, [])

  const onMessage = useCallback(async (event: WebViewMessageEvent) => {
    const message = parseWebMessage(event.nativeEvent.data)
    if (!message) return
    if (message.type === 'ready') {
      hideSplash()
    } else if (message.type === 'push:register') {
      send(await registerForPush())
    } else if (message.type === 'file:save') {
      try {
        await saveAndShare(message.filename, message.mimeType, message.base64)
      } catch { /* the share sheet was closed or the file could not be written */ }
    } else if (message.type === 'chrome') {
      setPageTop(message.top)
    } else if (message.type === 'share') {
      const { content, options } = shareContent(message, PLATFORM)
      try {
        await Share.share(content, options)
      } catch { /* the share sheet could not open */ }
    }
    // push:unregister needs nothing here: the page released the token with
    // the server, and nothing is sent to a released token.
  }, [send, hideSplash])

  const onShouldStartLoadWithRequest = useCallback((request: ShouldStartLoadRequest) => {
    // Frames inside the page (a map, a video) load where they are.
    if (request.isTopFrame === false) return true
    const where = routeNavigation(request.url)
    if (where === 'app') return true
    openOutside(request.url)
    return false
  }, [])

  const onNavigationStateChange = useCallback((state: WebViewNavigation) => {
    canGoBack.current = state.canGoBack
  }, [])

  const onLoadEnd = useCallback(() => {
    if (lateSplash.current) clearTimeout(lateSplash.current)
    lateSplash.current = setTimeout(hideSplash, SPLASH_AFTER_LOAD_MS)
  }, [hideSplash])

  const onLoad = useCallback(() => {
    loaded.current = true
    setFailed(false)
    pendingPath.current = null
  }, [])

  const retry = useCallback(() => {
    setFailed(false)
    loaded.current = false
    setAttempt((n) => n + 1)
  }, [])

  return (
    <View style={styles.root}>
      {/* The No signal screen is ink, like the splash. */}
      <StatusBar style={statusBarStyle(failed ? null : pageTop)} />
      {failed ? (
        <NoSignal onRetry={retry} />
      ) : (
        <WebView
          key={attempt}
          ref={web}
          source={source}
          style={styles.web}
          containerStyle={styles.web}
          originWhitelist={['*']}
          applicationNameForUserAgent={`FieldhorseApp/${VERSION}`}
          injectedJavaScriptBeforeContentLoaded={bootstrap}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          onOpenWindow={(e) => openOutside(e.nativeEvent.targetUrl)}
          setSupportMultipleWindows
          javaScriptCanOpenWindowsAutomatically
          onNavigationStateChange={onNavigationStateChange}
          onLoad={onLoad}
          onLoadEnd={onLoadEnd}
          onError={() => { if (!loaded.current) { setFailed(true); hideSplash() } }}
          onContentProcessDidTerminate={() => web.current?.reload()}
          onRenderProcessGone={() => web.current?.reload()}
          // The page draws its own safe areas (viewport-fit=cover).
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          allowsBackForwardNavigationGestures
          {...WEB_VIEW_BEHAVIOR}
          limitsNavigationsToAppBoundDomains={APP_BOUND}
          allowsInlineMediaPlayback
          sharedCookiesEnabled
          domStorageEnabled
          cacheEnabled
          geolocationEnabled
          mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
          allowFileAccess={false}
          setBuiltInZoomControls={false}
          textZoom={textZoomFor(fontScale)}
          webviewDebuggingEnabled={__DEV__}
          startInLoadingState
          renderLoading={() => (
            <View style={[styles.center, StyleSheet.absoluteFill]}>
              <ActivityIndicator color="#AD4029" />
            </View>
          )}
        />
      )}
    </View>
  )
}

function NoSignal({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.center} accessibilityRole="alert">
      <Text style={styles.title} accessibilityRole="header">No signal</Text>
      <Text style={styles.body}>Fieldhorse could not reach the internet. Check your signal or Wi Fi, then try again.</Text>
      <Pressable onPress={onRetry} style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]} accessibilityRole="button" hitSlop={8}>
        <Text style={styles.buttonText}>Try again</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK },
  web: { flex: 1, backgroundColor: INK },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: INK },
  title: { color: '#F2EDE4', fontSize: 24, fontWeight: '700', marginBottom: 12 },
  body: { color: '#C9C9C9', fontSize: 17, lineHeight: 24, textAlign: 'center', maxWidth: 420, marginBottom: 28 },
  button: { minHeight: 52, minWidth: 180, paddingHorizontal: 28, borderRadius: 14, backgroundColor: '#AD4029', alignItems: 'center', justifyContent: 'center' },
  buttonPressed: { opacity: 0.85 },
  // White on the copper accent reads 5.9 to 1, as on the web app's buttons.
  buttonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
})
