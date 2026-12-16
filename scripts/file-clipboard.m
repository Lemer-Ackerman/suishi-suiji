#import <AppKit/AppKit.h>

int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc < 2) return 1;
    NSMutableArray<NSPasteboardItem *> *urls = [NSMutableArray array];
    for (int i = 1; i < argc; i++) {
      NSString *path = [NSString stringWithUTF8String:argv[i]];
      if (!path.isAbsolutePath || ![NSFileManager.defaultManager fileExistsAtPath:path]) return 1;
      NSPasteboardItem *item = [NSPasteboardItem new];
      if (![item setString:[NSURL fileURLWithPath:path].absoluteString forType:NSPasteboardTypeFileURL]) return 1;
      [urls addObject:item];
    }
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    [board clearContents];
    if (![board writeObjects:urls]) return 1;
    // Let AppKit finish publishing all items before this short-lived helper exits.
    [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.2]];
    return board.pasteboardItems.count == urls.count ? 0 : 1;
  }
}
