//! Pixels of a web view, taken by the engine itself: no screen-recording permission, and only the page.

pub struct Frame {
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

impl Frame {
    pub fn jpeg(&self, quality: u8) -> Result<Vec<u8>, String> {
        let mut out = Vec::new();
        jpeg_encoder::Encoder::new(&mut out, quality)
            .encode(&self.rgba, self.w as u16, self.h as u16, jpeg_encoder::ColorType::Rgba)
            .map_err(|e| e.to_string())?;
        Ok(out)
    }

    pub fn png(&self) -> Result<Vec<u8>, String> {
        let mut out = Vec::new();
        let mut e = png::Encoder::new(&mut out, self.w, self.h);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        let mut w = e.write_header().map_err(|e| e.to_string())?;
        w.write_image_data(&self.rgba).map_err(|e| e.to_string())?;
        w.finish().map_err(|e| e.to_string())?;
        Ok(out)
    }

    /// Tells two pictures apart; even one changed digit matters in a debugger.
    pub fn signature(&self) -> u64 {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        self.rgba.hash(&mut h);
        h.finish()
    }
}

type Done = Box<dyn FnOnce(Result<Frame, String>)>;

/// Main thread only. `max_side` limits the longest side in pixels; `done` runs on the main thread.
#[cfg(target_os = "macos")]
pub fn snapshot(view: &wry::WebView, max_side: u32, done: Done) {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::NSImage;
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_core_graphics::{CGBitmapContextCreate, CGColorSpace, CGContext, CGImageAlphaInfo};
    use objc2_foundation::{NSError, NSNumber};
    use objc2_web_kit::WKSnapshotConfiguration;
    use wry::WebViewExtMacOS;

    let Some(mtm) = MainThreadMarker::new() else { return done(Err("not on the main thread".into())) };
    let web = view.webview();
    let size = web.frame().size;
    if size.width < 2.0 || size.height < 2.0 {
        return done(Err("the page isn't visible".into()));
    }
    let scale = web.window().map(|w| w.backingScaleFactor()).unwrap_or(1.0);
    let k = (max_side as f64 / (size.width.max(size.height) * scale)).min(1.0) * scale;
    let (w, h) = (((size.width * k) as usize & !1).max(2), ((size.height * k) as usize & !1).max(2));
    let done = std::cell::Cell::new(Some(done));
    let block = block2::RcBlock::new(move |img: *mut NSImage, err: *mut NSError| {
        let Some(done) = done.take() else { return };
        let frame = (|| {
            let img = unsafe { img.as_ref() }.ok_or_else(|| unsafe { err.as_ref() }.map(|e| e.localizedDescription().to_string()).unwrap_or_else(|| "no image".into()))?;
            let cg = unsafe { img.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None) }.ok_or("no image")?;
            let mut rgba = vec![0u8; w * h * 4];
            let space = CGColorSpace::new_device_rgb().ok_or("no colour space")?;
            let ctx = unsafe { CGBitmapContextCreate(rgba.as_mut_ptr().cast(), w, h, 8, w * 4, Some(&space), CGImageAlphaInfo::NoneSkipLast.0) }.ok_or("no bitmap context")?;
            CGContext::draw_image(Some(&ctx), CGRect { origin: CGPoint { x: 0.0, y: 0.0 }, size: CGSize { width: w as f64, height: h as f64 } }, Some(&cg));
            drop(ctx);
            rgba.chunks_exact_mut(4).for_each(|p| p[3] = 255);
            Ok(Frame { w: w as u32, h: h as u32, rgba })
        })();
        done(frame);
    });
    unsafe {
        let cfg = WKSnapshotConfiguration::new(mtm);
        cfg.setSnapshotWidth(Some(&NSNumber::initWithDouble(NSNumber::alloc(), w as f64 / scale)));
        web.takeSnapshotWithConfiguration_completionHandler(Some(&cfg), &block);
    }
}

#[cfg(windows)]
pub fn snapshot(view: &wry::WebView, max_side: u32, done: Done) {
    use webview2_com::{CapturePreviewCompletedHandler, Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG};
    use windows::Win32::{System::Com::{STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET}, UI::Shell::SHCreateMemStream};
    use wry::WebViewExtWindows;

    let Some(stream) = (unsafe { SHCreateMemStream(None) }) else { return done(Err("out of memory".into())) };
    let out = stream.clone();
    // Shared so a synchronous failure can still report through `done`.
    let done = std::rc::Rc::new(std::cell::Cell::new(Some(done)));
    let later = done.clone();
    let handler = CapturePreviewCompletedHandler::create(Box::new(move |res| {
        let Some(done) = later.take() else { return Ok(()) };
        done((|| {
            res.map_err(|e| e.to_string())?;
            let bytes = unsafe {
                let mut st = STATSTG::default();
                out.Stat(&mut st, STATFLAG_NONAME).map_err(|e| e.to_string())?;
                out.Seek(0, STREAM_SEEK_SET, None).map_err(|e| e.to_string())?;
                let mut buf = vec![0u8; st.cbSize as usize];
                let mut read = 0u32;
                out.Read(buf.as_mut_ptr().cast(), buf.len() as u32, Some(&mut read)).ok().map_err(|e| e.to_string())?;
                buf.truncate(read as usize);
                buf
            };
            let mut dec = jpeg_decoder::Decoder::new(bytes.as_slice());
            let rgb = dec.decode().map_err(|e| e.to_string())?;
            let i = dec.info().ok_or("no image")?;
            Ok(shrink(&rgb, i.width as usize, i.height as usize, max_side as usize))
        })());
        Ok(())
    }));
    let sent = unsafe { view.webview().CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, &stream, &handler) };
    if let (Err(e), Some(done)) = (sent, done.take()) {
        done(Err(e.to_string()));
    }
}

/// RGB → RGBA, box-averaged down so the longest side fits `max`.
#[cfg(any(windows, test))]
fn shrink(rgb: &[u8], w: usize, h: usize, max: usize) -> Frame {
    let k = (max as f64 / w.max(h) as f64).min(1.0);
    let (tw, th) = (((w as f64 * k) as usize & !1).max(2), ((h as f64 * k) as usize & !1).max(2));
    let mut rgba = Vec::with_capacity(tw * th * 4);
    for y in 0..th {
        let (y0, y1) = (y * h / th, ((y + 1) * h / th).max(y * h / th + 1).min(h));
        for x in 0..tw {
            let (x0, x1) = (x * w / tw, ((x + 1) * w / tw).max(x * w / tw + 1).min(w));
            let (mut acc, mut n) = ([0u32; 3], 0u32);
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = (sy * w + sx) * 3;
                    (0..3).for_each(|c| acc[c] += rgb[i + c] as u32);
                    n += 1;
                }
            }
            rgba.extend(acc.map(|a| (a / n.max(1)) as u8));
            rgba.push(255);
        }
    }
    Frame { w: tw as u32, h: th as u32, rgba }
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn snapshot(_: &wry::WebView, _: u32, done: Done) {
    done(Err("captures aren't supported on this platform".into()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shrinks_and_encodes() {
        let f = shrink(&[100u8; 400 * 200 * 3], 400, 200, 100);
        assert_eq!((f.w, f.h), (100, 50));
        assert_eq!(&f.rgba[..4], &[100, 100, 100, 255]);
        assert_eq!(&f.jpeg(80).unwrap()[..2], &[0xff, 0xd8]);
        assert_eq!(&f.png().unwrap()[1..4], b"PNG");
        let mut g = Frame { w: f.w, h: f.h, rgba: f.rgba.clone() };
        assert_eq!(f.signature(), g.signature());
        g.rgba[5] ^= 1;
        assert_ne!(f.signature(), g.signature());
    }
}
