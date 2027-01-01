#import <AppKit/AppKit.h>
#import <UserNotifications/UserNotifications.h>
#import <WebKit/WebKit.h>

// Tauri's navigation callback has only a URL. WebKit also tells us whether this
// is the main frame, which lets an app in the preview navigate independently.
@interface Launchpad : NSObject <WKNavigationDelegate, WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate>
@property(nonatomic, strong) id<WKNavigationDelegate> original;
@property(nonatomic, weak) WKWebView *view;
@property(nonatomic, strong) NSNumber *port;
@property(nonatomic, strong) NSPasteboard *clipboard;
@end

static void deliver(NSDictionary *notice, void (^completion)(NSError *)) {
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = notice[@"title"];
    content.body = notice[@"body"];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:notice[@"route"] content:content trigger:nil];
    [UNUserNotificationCenter.currentNotificationCenter addNotificationRequest:request withCompletionHandler:completion];
}

void postNotice(const char *json) {
    if (!NSBundle.mainBundle.bundleIdentifier || NSApp.isActive) return;
    NSData *data = [NSData dataWithBytes:json length:strlen(json)];
    NSDictionary *notice = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
    if (notice) deliver(notice, nil);
}

@implementation Launchpad
- (BOOL)respondsToSelector:(SEL)s {
    return [super respondsToSelector:s] || [self.original respondsToSelector:s];
}
- (id)forwardingTargetForSelector:(SEL)s { return self.original; }

- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *url = action.request.URL;
    if (action.targetFrame.mainFrame &&
        !([url.scheme isEqual:@"http"] && [url.host isEqual:@"127.0.0.1"] && [url.port isEqual:self.port])) {
        decide(WKNavigationActionPolicyCancel);
        if ([url.scheme isEqual:@"https"] || [url.scheme isEqual:@"http"])
            [NSWorkspace.sharedWorkspace openURL:url];
        return;
    }
    [self.original webView:view decidePolicyForNavigationAction:action decisionHandler:decide];
}

// Only the signed-in top page has these operations. No command runs a program,
// names a file, reads keys, or grants an embedded app access to the Mac.
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
    replyHandler:(void (^)(id, NSString *))reply {
    WKSecurityOrigin *from = message.frameInfo.securityOrigin;
    if (!message.frameInfo.mainFrame || ![from.protocol isEqual:@"http"] || ![from.host isEqual:@"127.0.0.1"] ||
        from.port != self.port.integerValue || ![message.body isKindOfClass:NSDictionary.class]) {
        reply(nil, @"Only Launchpad can do that.");
        return;
    }
    NSDictionary *m = message.body;
    if ([m[@"action"] isEqual:@"read"]) {
        reply([self.clipboard stringForType:NSPasteboardTypeString] ?: @"", nil);
    } else if ([m[@"action"] isEqual:@"copy"] && [m[@"text"] isKindOfClass:NSString.class]) {
        [self.clipboard clearContents];
        reply(nil, [self.clipboard setString:m[@"text"] forType:NSPasteboardTypeString] ? nil : @"Couldn't copy.");
    } else if (!NSBundle.mainBundle.bundleIdentifier) {
        reply(@"denied", nil); // cargo run has no application identity
    } else {
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        if ([m[@"action"] isEqual:@"permission"]) {
            [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                UNAuthorizationStatus status = settings.authorizationStatus;
                dispatch_async(dispatch_get_main_queue(), ^{
                    reply(status == UNAuthorizationStatusNotDetermined ? @"default" : status == UNAuthorizationStatusDenied ? @"denied" : @"granted", nil);
                });
            }];
        } else if ([m[@"action"] isEqual:@"enable"]) {
            [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionBadge
                completionHandler:^(BOOL granted, __unused NSError *error) {
                    dispatch_async(dispatch_get_main_queue(), ^{ reply(granted ? @"granted" : @"denied", nil); });
                }];
        } else if ([m[@"action"] isEqual:@"notify"] && [m[@"title"] isKindOfClass:NSString.class] &&
                   [m[@"body"] isKindOfClass:NSString.class] && [m[@"route"] isKindOfClass:NSString.class]) {
            deliver(m, ^(NSError *error) {
                dispatch_async(dispatch_get_main_queue(), ^{ reply(nil, error.localizedDescription); });
            });
        } else reply(nil, @"Unknown action.");
    }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center didReceiveNotificationResponse:(UNNotificationResponse *)response
    withCompletionHandler:(void (^)(void))done {
    NSString *route = response.notification.request.identifier;
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([route hasPrefix:@"/run/"] || [route hasPrefix:@"/repo/"]) {
            [NSApp activateIgnoringOtherApps:YES];
            [self.view.window makeKeyAndOrderFront:nil];
            [self.view callAsyncJavaScript:@"location.hash = route" arguments:@{@"route": route}
                inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
        }
        done();
    });
}
@end

// These aren't in Apple's headers, and may be missing from another macOS.
@interface WKPreferences (Launchpad)
+ (NSArray<NSObject *> *)_features;
- (void)_setEnabled:(BOOL)value forFeature:(NSObject *)feature;
@end

// WebKit draws pages about 60 times a second, even on a screen that shows 120,
// which also holds back a game in the preview. This turns that one preference
// off. Where it's called something else the window stays at 60.
static void drawAtFullRate(WKPreferences *preferences) {
    if (![WKPreferences respondsToSelector:@selector(_features)] || ![preferences respondsToSelector:@selector(_setEnabled:forFeature:)]) return;
    for (NSObject *feature in WKPreferences._features) {
        if (![feature respondsToSelector:@selector(key)] || ![[feature valueForKey:@"key"] isEqual:@"PreferPageRenderingUpdatesNear60FPSEnabled"]) continue;
        [preferences _setEnabled:NO forFeature:feature];
        return;
    }
}

void connectWindow(void *ptr, const char *link, bool isolated) {
    WKWebView *view = (__bridge WKWebView *)ptr;
    NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:link]];
    Launchpad *bridge = [Launchpad new];
    bridge.view = view;
    bridge.port = url.port;
    bridge.original = view.navigationDelegate;
    bridge.clipboard = isolated ? NSPasteboard.pasteboardWithUniqueName : NSPasteboard.generalPasteboard;
    [view.configuration.userContentController addScriptMessageHandlerWithReply:bridge contentWorld:WKContentWorld.pageWorld name:@"launchpad"];
    view.navigationDelegate = bridge;
    if (NSBundle.mainBundle.bundleIdentifier) UNUserNotificationCenter.currentNotificationCenter.delegate = bridge;
    drawAtFullRate(view.configuration.preferences);
    [view loadRequest:[NSURLRequest requestWithURL:url]];
}

void showInstance(int pid) {
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if ([app.bundleIdentifier isEqual:NSBundle.mainBundle.bundleIdentifier])
        [app activateWithOptions:NSApplicationActivateIgnoringOtherApps];
}
