#import <AppKit/AppKit.h>

int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc < 2) return 1;
    NSMutableArray<NSURL *> *urls = [NSMutableArray array];
    for (int i = 1; i < argc; i++) {
      NSString *path = [NSString stringWithUTF8String:argv[i]];
      if (!path.isAbsolutePath || ![NSFileManager.defaultManager fileExistsAtPath:path]) return 1;
      [urls addObject:[NSURL fileURLWithPath:path]];
    }
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    [board clearContents];
    return [board writeObjects:urls] ? 0 : 1;
  }
}
