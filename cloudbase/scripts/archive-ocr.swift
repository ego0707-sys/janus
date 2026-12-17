// Local OCR for image-only source pages. No network or third party service.
import Foundation
import Vision
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.usesLanguageCorrection = false
let url = URL(fileURLWithPath: CommandLine.arguments[1])
try VNImageRequestHandler(url: url).perform([request])
for item in request.results ?? [] {
    if let line = item.topCandidates(1).first { print(line.string) }
}
