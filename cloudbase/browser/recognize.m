#import <Foundation/Foundation.h>
#import <Vision/Vision.h>

// One visible crop per invocation. Never persist or log the image or text.
int main(void) {
    @autoreleasepool {
        NSData *bytes = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        if (!bytes.length || bytes.length > 16 * 1024 * 1024) return 2;
        VNRecognizeTextRequest *request = [VNRecognizeTextRequest new];
        request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
        request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
        request.usesLanguageCorrection = YES;
        VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithData:bytes options:@{}];
        if (![handler performRequests:@[request] error:NULL]) return 3;
        NSMutableArray *lines = [NSMutableArray array];
        for (VNRecognizedTextObservation *observation in request.results) {
            VNRecognizedText *best = [observation topCandidates:1].firstObject;
            if (best.confidence >= 0.35 && best.string.length) [lines addObject:best.string];
        }
        NSData *data = [NSJSONSerialization dataWithJSONObject:lines options:0 error:NULL];
        if (!data) return 4;
        [[NSFileHandle fileHandleWithStandardOutput] writeData:data];
    }
    return 0;
}
