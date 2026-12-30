//! H.264/MP4 encoder for browser recordings (OpenH264, built in: no ffmpeg). Ported from Lemon Studio.

use super::capture::Frame;
use openh264::encoder::{Encoder, EncoderConfig, FrameType};
use openh264::formats::{RgbaSliceU8, YUVBuffer};
use std::collections::VecDeque;
use std::path::Path;

pub const FPS: u32 = 15;
/// A piece can only start at a keyframe: one every 2 s.
const KEY_EVERY: usize = 2 * FPS as usize;

pub struct Mp4 {
    enc: Encoder,
    w: usize,
    h: usize,
    sps: Option<Vec<u8>>,
    pps: Option<Vec<u8>>,
    last: Option<YUVBuffer>,
    samples: VecDeque<(Vec<u8>, bool)>,
    /// Samples already let go: the first one kept is at this tick.
    dropped: usize,
}

impl Mp4 {
    pub fn new(w: u32, h: u32) -> Result<Self, String> {
        let (w, h) = ((w as usize & !1).max(16), (h as usize & !1).max(16)); // 4:2:0 needs even sizes
        // UI text needs more bits than game footage at the same size.
        let bitrate = ((w * h) as f64 * FPS as f64 * 0.3).clamp(2e6, 12e6) as u32;
        let cfg = EncoderConfig::new().set_bitrate_bps(bitrate).max_frame_rate(FPS as f32).enable_skip_frame(false).set_multiple_thread_idc(2);
        let enc = Encoder::with_api_config(openh264::OpenH264API::from_source(), cfg).map_err(|e| e.to_string())?;
        Ok(Self { enc, w, h, sps: None, pps: None, last: None, samples: VecDeque::new(), dropped: 0 })
    }

    pub fn frames(&self) -> usize {
        self.dropped + self.samples.len()
    }

    /// Last keyframe at or before `tick` (or the first one kept), as an index: pictures only decode from there.
    fn key_at(&self, tick: usize) -> usize {
        let i = tick.saturating_sub(self.dropped);
        self.samples.iter().take(i + 1).rposition(|(_, key)| *key).unwrap_or(0)
    }

    /// Lets go of everything not needed to play from `tick` on.
    pub fn forget_before(&mut self, tick: usize) {
        let n = self.key_at(tick);
        self.samples.drain(..n);
        self.dropped += n;
    }

    /// Adds a frame at `tick` (1/FPS s). Missed ticks repeat the previous image, so the video keeps real time.
    pub fn push(&mut self, f: &Frame, tick: usize) -> Result<(), String> {
        if tick < self.frames() {
            return Ok(());
        }
        self.pad_to(tick)?;
        let px = letterbox(f, self.w, self.h);
        self.last = Some(YUVBuffer::from_rgb_source(RgbaSliceU8::new(&px, (self.w, self.h))));
        self.emit()
    }

    pub fn pad_to(&mut self, count: usize) -> Result<(), String> {
        while self.last.is_some() && self.frames() < count {
            let before = self.frames();
            self.emit()?;
            if self.frames() == before {
                return Err("the encoder skipped a frame".into());
            }
        }
        Ok(())
    }

    fn emit(&mut self) -> Result<(), String> {
        if self.frames() % KEY_EVERY == 0 {
            self.enc.force_intra_frame();
        }
        let bs = self.enc.encode(self.last.as_ref().ok_or("no image")?).map_err(|e| e.to_string())?;
        let key = matches!(bs.frame_type(), FrameType::IDR | FrameType::I);
        let mut sample = Vec::new();
        for nal in openh264::nal_units(&bs.to_vec()) {
            let body = nal.iter().position(|&b| b == 1).map(|i| &nal[i + 1..]).unwrap_or(nal); // drop start code
            match body.first().map(|b| b & 0x1f) {
                Some(7) => self.sps = Some(body.to_vec()),
                Some(8) => self.pps = Some(body.to_vec()),
                Some(_) => {
                    sample.extend((body.len() as u32).to_be_bytes());
                    sample.extend(body);
                }
                None => {}
            }
        }
        if !sample.is_empty() {
            self.samples.push_back((sample, key));
        }
        Ok(())
    }

    /// Writes the ticks `from..to`, starting at the keyframe before `from`. Returns the tick it really starts at.
    pub fn write(&self, from: usize, to: usize, out: &Path) -> Result<usize, String> {
        let e = |e: mp4::Error| e.to_string();
        let (sps, pps) = (self.sps.clone().ok_or("no frames were recorded")?, self.pps.clone().ok_or("encoder produced no PPS")?);
        let first = self.key_at(from);
        let last = to.saturating_sub(self.dropped).clamp(first + 1, self.samples.len().max(first + 1));
        let file = std::fs::File::create(out).map_err(|e| e.to_string())?;
        let brand = |s: &str| s.parse::<mp4::FourCC>().unwrap();
        let cfg = mp4::Mp4Config { major_brand: brand("isom"), minor_version: 512, compatible_brands: vec![brand("isom"), brand("iso2"), brand("avc1"), brand("mp41")], timescale: 1000 };
        let mut mw = mp4::Mp4Writer::write_start(std::io::BufWriter::new(file), &cfg).map_err(e)?;
        mw.add_track(&mp4::TrackConfig {
            track_type: mp4::TrackType::Video,
            timescale: FPS * 1000,
            language: "und".into(),
            media_conf: mp4::MediaConfig::AvcConfig(mp4::AvcConfig { width: self.w as u16, height: self.h as u16, seq_param_set: sps, pic_param_set: pps }),
        })
        .map_err(e)?;
        for (i, (bytes, key)) in self.samples.iter().take(last).skip(first).enumerate() {
            mw.write_sample(1, &mp4::Mp4Sample { start_time: i as u64 * 1000, duration: 1000, rendering_offset: 0, is_sync: *key, bytes: mp4::Bytes::copy_from_slice(bytes) }).map_err(e)?;
        }
        mw.write_end().map_err(e)?;
        Ok(self.dropped + first)
    }
}

/// Fits a frame into w×h keeping its aspect (the view can be resized while recording).
fn letterbox(f: &Frame, w: usize, h: usize) -> Vec<u8> {
    let (fw, fh) = (f.w as usize, f.h as usize);
    if (fw, fh) == (w, h) {
        return f.rgba.clone();
    }
    let mut out = vec![0u8; w * h * 4];
    if fw == 0 || fh == 0 {
        return out;
    }
    let s = (w as f64 / fw as f64).min(h as f64 / fh as f64);
    let (tw, th) = (((fw as f64 * s) as usize).clamp(1, w), ((fh as f64 * s) as usize).clamp(1, h));
    let (ox, oy) = ((w - tw) / 2, (h - th) / 2);
    for y in 0..th {
        let sy = (y * fh / th).min(fh - 1);
        for x in 0..tw {
            let si = (sy * fw + (x * fw / tw).min(fw - 1)) * 4;
            let di = ((y + oy) * w + x + ox) * 4;
            out[di..di + 4].copy_from_slice(&f.rgba[si..si + 4]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(w: u32, h: u32, c: u8) -> Frame {
        Frame { w, h, rgba: vec![c; (w * h * 4) as usize] }
    }

    #[test]
    fn keeps_real_time_when_frames_drop_or_the_view_is_resized() {
        let out = std::env::temp_dir().join(format!("orbitr-video-{}.mp4", std::process::id()));
        let mut m = Mp4::new(320, 200).unwrap();
        m.push(&frame(320, 200, 90), 0).unwrap();
        m.push(&frame(100, 300, 200), 4).unwrap(); // 3 ticks missed, other size
        m.push(&frame(320, 200, 10), 2).unwrap(); // late: ignored
        m.pad_to(30).unwrap();
        assert_eq!(m.write(0, 30, &out).unwrap(), 0);
        let f = std::fs::File::open(&out).unwrap();
        let size = f.metadata().unwrap().len();
        let r = mp4::Mp4Reader::read_header(std::io::BufReader::new(f), size).unwrap();
        let t = r.tracks().values().next().unwrap();
        assert_eq!((t.width(), t.height(), t.sample_count()), (320, 200, 30));
        assert!((t.frame_rate() - FPS as f64).abs() < 0.1);
        let _ = std::fs::remove_file(out);
    }

    #[test]
    fn cuts_a_piece_and_forgets_the_rest() {
        let out = std::env::temp_dir().join(format!("orbitr-cut-{}.mp4", std::process::id()));
        let mut m = Mp4::new(320, 200).unwrap();
        m.push(&frame(320, 200, 90), 0).unwrap();
        m.pad_to(200).unwrap();
        let start = m.write(100, 160, &out).unwrap();
        assert!(start <= 100 && start > 100 - 2 * FPS as usize - 1, "{start}");
        let count = |p: &Path| {
            let f = std::fs::File::open(p).unwrap();
            let size = f.metadata().unwrap().len();
            mp4::Mp4Reader::read_header(std::io::BufReader::new(f), size).unwrap().tracks().values().next().unwrap().sample_count() as usize
        };
        assert_eq!(count(&out), 160 - start);
        m.forget_before(150);
        assert_eq!(m.frames(), 200);
        let start = m.write(0, 200, &out).unwrap(); // the beginning is gone: from the oldest kept
        assert!(start > 100 && start <= 150);
        assert_eq!(count(&out), 200 - start);
        let _ = std::fs::remove_file(out);
    }
}
