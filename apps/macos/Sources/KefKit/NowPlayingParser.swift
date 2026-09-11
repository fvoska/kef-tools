import Foundation

public enum NowPlayingParser {
    /// Accepts the array-wrapped `getData` response or the bare object from an event.
    public static func parse(_ json: JSONValue) -> NowPlaying {
        let obj: JSONValue
        if case .array = json { obj = json[0] } else { obj = json }

        let track = obj["trackRoles"]
        let trackMeta = track["mediaData"]["metaData"]
        let mediaMeta = obj["mediaRoles"]["mediaData"]["metaData"]

        var controls: Controls?
        if case .object(let dict) = obj["controls"] {
            controls = Controls(
                pause: dict["pause"]?.boolValue ?? false,
                next: dict["next_"]?.boolValue ?? false,
                previous: dict["previous"]?.boolValue ?? false
            )
        }

        return NowPlaying(
            state: PlaybackState(raw: obj["state"].stringValue),
            title: track["title"].stringValue,
            artist: trackMeta["artist"].stringValue,
            album: trackMeta["album"].stringValue,
            coverURL: track["icon"].stringValue.flatMap { URL(string: $0) },
            durationMs: obj["status"]["duration"].intValue ?? 0,
            serviceName: obj["mediaRoles"]["title"].stringValue,
            serviceNameOverride: trackMeta["serviceNameOverride"].stringValue,
            serviceID: mediaMeta["serviceID"].stringValue,
            playLogicPath: trackMeta["playLogicPath"].stringValue ?? mediaMeta["playLogicPath"].stringValue,
            controls: controls
        )
    }
}
