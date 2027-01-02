import Foundation
import Vision

enum OcrCliError: Error, CustomStringConvertible {
  case usage
  case fileNotFound(String)
  case invalidImageURL(String)

  var description: String {
    switch self {
    case .usage:
      return "Usage: book-ocr-vision <image-path> | --batch-stdin"
    case .fileNotFound(let path):
      return "Error: Image file not found: \(path)"
    case .invalidImageURL(let path):
      return "Error: Invalid image path: \(path)"
    }
  }
}

func recognizeText(at imagePath: String) throws -> String {
  guard FileManager.default.fileExists(atPath: imagePath) else {
    throw OcrCliError.fileNotFound(imagePath)
  }

  let fileURL = URL(fileURLWithPath: imagePath)
  guard fileURL.isFileURL else {
    throw OcrCliError.invalidImageURL(imagePath)
  }

  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["th-TH", "en-US"]
  request.usesLanguageCorrection = true

  let handler = VNImageRequestHandler(url: fileURL, options: [:])
  try handler.perform([request])

  let observations = request.results ?? []
  let lines = observations.compactMap { $0.topCandidates(1).first?.string }
  return lines.joined(separator: "\n")
}

func writeStderr(_ message: String) {
  let data = Data((message + "\n").utf8)
  FileHandle.standardError.write(data)
}

func writeBatchJsonLine(path: String, text: String, error: String?) {
  let payload: [String: Any] = [
    "path": path,
    "text": text,
    "error": error ?? NSNull(),
  ]
  guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []) else {
    writeStderr("Error: Failed to encode JSON response for: \(path)")
    return
  }
  var line = data
  line.append(0x0A)
  FileHandle.standardOutput.write(line)
  fflush(stdout)
}

do {
  let args = CommandLine.arguments
  guard args.count >= 2, !args[1].isEmpty, args[1] != "-h", args[1] != "--help" else {
    throw OcrCliError.usage
  }

  if args[1] == "--batch-stdin" {
    while let rawLine = readLine(strippingNewline: true) {
      let imagePath = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : rawLine
      if imagePath.isEmpty {
        continue
      }
      autoreleasepool {
        do {
          let text = try recognizeText(at: imagePath)
          writeBatchJsonLine(path: imagePath, text: text, error: nil)
        } catch {
          writeBatchJsonLine(path: imagePath, text: "", error: String(describing: error))
        }
      }
    }
  } else {
    let text = try recognizeText(at: args[1])
    if !text.isEmpty {
      FileHandle.standardOutput.write(Data((text + "\n").utf8))
    }
  }
} catch {
  writeStderr(String(describing: error))
  exit(1)
}
