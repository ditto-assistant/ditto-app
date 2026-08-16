import Foundation
import Capacitor

@objc(DittoNativeHttpStreamPlugin)
public class DittoNativeHttpStreamPlugin: CAPPlugin, CAPBridgedPlugin, URLSessionDataDelegate {
    public let identifier = "DittoNativeHttpStreamPlugin"
    public let jsName = "DittoNativeHttpStream"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise)
    ]

    private var session: URLSession?
    private var streamIdsByTaskId: [Int: String] = [:]
    private var tasksByStreamId: [String: URLSessionDataTask] = [:]
    private var pendingDataByTaskId: [Int: Data] = [:]
    private var pendingFlushByTaskId: [Int: DispatchWorkItem] = [:]
    private let stateQueue = DispatchQueue(label: "ai.omniaura.ditto.native-http-stream")
    private let streamFlushInterval: TimeInterval = 0.016
    private let streamFlushByteLimit = 32 * 1024

    override public func load() {
        let configuration = URLSessionConfiguration.default
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    @objc func request(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else {
            call.reject("Missing stream id")
            return
        }

        guard let urlString = call.getString("url"), let url = URL(string: urlString) else {
            call.reject("Invalid stream URL")
            return
        }

        guard let session = session else {
            call.reject("Native streaming session is unavailable")
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = call.getString("method") ?? "GET"

        if let headers = call.getObject("headers") {
            for (key, value) in headers {
                if let headerValue = value as? String {
                    request.setValue(headerValue, forHTTPHeaderField: key)
                }
            }
        }

        if let body = call.getString("body") {
            request.httpBody = body.data(using: .utf8)
        }

        let task = session.dataTask(with: request)
        stateQueue.sync {
            streamIdsByTaskId[task.taskIdentifier] = id
            tasksByStreamId[id] = task
        }
        task.resume()
        call.resolve(["id": id])
    }

    @objc func cancel(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.resolve()
            return
        }

        let task = stateQueue.sync {
            tasksByStreamId[id]
        }
        task?.cancel()
        call.resolve()
    }

    public func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard let id = streamId(for: dataTask) else {
            completionHandler(.cancel)
            return
        }

        if let httpResponse = response as? HTTPURLResponse {
            notifyStreamEvent([
                "id": id,
                "type": "open",
                "status": httpResponse.statusCode,
                "headers": headers(from: httpResponse)
            ])
        } else {
            notifyStreamEvent([
                "id": id,
                "type": "open",
                "status": 200,
                "headers": [String: String]()
            ])
        }

        completionHandler(.allow)
    }

    public func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive data: Data
    ) {
        buffer(data, for: dataTask)
    }

    public func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didCompleteWithError error: Error?
    ) {
        guard let id = streamId(for: task) else { return }
        // A final URLSession callback can arrive before the 16 ms coalescing
        // window fires. Drain first so JavaScript always observes every byte
        // before complete/error, then clear all per-task state.
        if let pendingData = drainBufferedData(for: task) {
            notifyChunk(id: id, data: pendingData)
        }
        if let error = error {
            notifyStreamEvent([
                "id": id,
                "type": "error",
                "message": error.localizedDescription
            ])
        } else {
            notifyStreamEvent([
                "id": id,
                "type": "complete"
            ])
        }
        clearTask(task)
    }

    private func streamId(for task: URLSessionTask) -> String? {
        stateQueue.sync {
            streamIdsByTaskId[task.taskIdentifier]
        }
    }

    private func clearTask(_ task: URLSessionTask) {
        stateQueue.sync {
            pendingFlushByTaskId.removeValue(forKey: task.taskIdentifier)?.cancel()
            pendingDataByTaskId.removeValue(forKey: task.taskIdentifier)
            if let id = streamIdsByTaskId.removeValue(forKey: task.taskIdentifier) {
                tasksByStreamId.removeValue(forKey: id)
            }
        }
    }

    private func buffer(_ data: Data, for task: URLSessionTask) {
        let taskId = task.taskIdentifier
        var immediateChunk: (id: String, data: Data)?

        stateQueue.sync {
            guard let id = streamIdsByTaskId[taskId] else { return }
            pendingDataByTaskId[taskId, default: Data()].append(data)

            if pendingDataByTaskId[taskId]!.count >= streamFlushByteLimit {
                pendingFlushByTaskId.removeValue(forKey: taskId)?.cancel()
                immediateChunk = (id, pendingDataByTaskId.removeValue(forKey: taskId)!)
                return
            }

            guard pendingFlushByTaskId[taskId] == nil else { return }
            let workItem = DispatchWorkItem { [weak self] in
                self?.flushBufferedData(taskId: taskId)
            }
            pendingFlushByTaskId[taskId] = workItem
            stateQueue.asyncAfter(
                deadline: .now() + streamFlushInterval,
                execute: workItem
            )
        }

        if let immediateChunk {
            notifyChunk(id: immediateChunk.id, data: immediateChunk.data)
        }
    }

    private func flushBufferedData(taskId: Int) {
        pendingFlushByTaskId.removeValue(forKey: taskId)
        guard
            let id = streamIdsByTaskId[taskId],
            let data = pendingDataByTaskId.removeValue(forKey: taskId),
            !data.isEmpty
        else { return }
        notifyChunk(id: id, data: data)
    }

    private func drainBufferedData(for task: URLSessionTask) -> Data? {
        stateQueue.sync {
            pendingFlushByTaskId.removeValue(forKey: task.taskIdentifier)?.cancel()
            return pendingDataByTaskId.removeValue(forKey: task.taskIdentifier)
        }
    }

    private func notifyChunk(id: String, data: Data) {
        notifyStreamEvent([
            "id": id,
            "type": "chunk",
            "data": data.base64EncodedString()
        ])
    }

    private func headers(from response: HTTPURLResponse) -> [String: String] {
        var headers: [String: String] = [:]
        for (key, value) in response.allHeaderFields {
            headers[String(describing: key)] = String(describing: value)
        }
        return headers
    }

    private func notifyStreamEvent(_ data: [String: Any]) {
        DispatchQueue.main.async {
            self.notifyListeners("streamEvent", data: data)
        }
    }
}
