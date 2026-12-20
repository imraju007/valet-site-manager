//! Native alert() / confirm() / prompt() for the macOS web view.
//!
//! WKWebView shows nothing for these unless its UI delegate implements them,
//! and wry's delegate doesn't: confirm() returns false at once, so "Delete
//! this task?" and the other confirms would silently do nothing. This adds the
//! three methods to wry's delegate class and sets the delegate again so WebKit
//! notices them. (Tauri's dialog plugin "fixes" this by replacing confirm()
//! with an async version that always counts as yes — not used here.)

use std::ffi::{c_char, CStr};

use block2::Block;
use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{msg_send, sel};
use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};

fn ns_to_string(s: *mut AnyObject) -> String {
    if s.is_null() { return String::new(); }
    unsafe {
        let p: *const c_char = msg_send![&*s, UTF8String];
        if p.is_null() { String::new() } else { CStr::from_ptr(p).to_string_lossy().into_owned() }
    }
}

fn host_of(frame: *mut AnyObject) -> String {
    // Title like a browser's: the page's host, e.g. "127.0.0.1:17841 says".
    if frame.is_null() { return "Site Manager".into(); }
    unsafe {
        let origin: *mut AnyObject = msg_send![&*frame, securityOrigin];
        if origin.is_null() { return "Site Manager".into(); }
        let host: *mut AnyObject = msg_send![&*origin, host];
        let h = ns_to_string(host);
        if h.is_empty() || h == "127.0.0.1" || h == "localhost" { "Site Manager".into() } else { h }
    }
}

extern "C-unwind" fn alert_panel(
    _this: &AnyObject, _cmd: Sel, _wv: *mut AnyObject, message: *mut AnyObject,
    frame: *mut AnyObject, handler: &Block<dyn Fn()>,
) {
    MessageDialog::new().set_level(MessageLevel::Info).set_title(host_of(frame))
        .set_description(ns_to_string(message)).set_buttons(MessageButtons::Ok).show();
    handler.call(());
}

extern "C-unwind" fn confirm_panel(
    _this: &AnyObject, _cmd: Sel, _wv: *mut AnyObject, message: *mut AnyObject,
    frame: *mut AnyObject, handler: &Block<dyn Fn(Bool)>,
) {
    let r = MessageDialog::new().set_level(MessageLevel::Warning).set_title(host_of(frame))
        .set_description(ns_to_string(message)).set_buttons(MessageButtons::OkCancel).show();
    handler.call((Bool::new(matches!(r, MessageDialogResult::Ok | MessageDialogResult::Yes)),));
}

extern "C-unwind" fn prompt_panel(
    _this: &AnyObject, _cmd: Sel, _wv: *mut AnyObject, _prompt: *mut AnyObject,
    _default: *mut AnyObject, _frame: *mut AnyObject, handler: &Block<dyn Fn(*mut AnyObject)>,
) {
    // Not used by the dashboard; answer "cancelled" (null) instead of hanging.
    handler.call((std::ptr::null_mut(),));
}

unsafe fn add(cls: &AnyClass, name: Sel, imp: Imp, types: &CStr) {
    // Returns NO when the class already has it (a later wry) — fine.
    objc2::ffi::class_addMethod(cls as *const AnyClass as *mut AnyClass, name, imp, types.as_ptr());
}

pub fn install(win: &tauri::WebviewWindow) {
    let _ = win.with_webview(|wv| unsafe {
        let wk = &*(wv.inner() as *mut AnyObject);
        let del: *mut AnyObject = msg_send![wk, UIDelegate];
        if del.is_null() { return; }
        let cls = (*del).class();
        add(cls, sel!(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:),
            std::mem::transmute::<*const (), Imp>(alert_panel as *const ()), c"v@:@@@@?");
        add(cls, sel!(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:),
            std::mem::transmute::<*const (), Imp>(confirm_panel as *const ()), c"v@:@@@@?");
        add(cls, sel!(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:),
            std::mem::transmute::<*const (), Imp>(prompt_panel as *const ()), c"v@:@@@@@?");
        // WebKit reads which methods the delegate has when it's set — set it again.
        let _: () = msg_send![wk, setUIDelegate: del];
    });
}
