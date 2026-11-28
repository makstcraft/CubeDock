fn main() {
  build_cubiomes();
  tauri_build::build()
}

/// Compile vendor/cubiomes (MIT) and our shim. cubiomes doesn't build with MSVC's `cl`, so we use
/// clang-cl (LLVM): `CUBIOMES_CC` if set, else LLVM's default install folder, else `clang-cl` on PATH.
fn build_cubiomes() {
  let root = std::path::Path::new("vendor/cubiomes");
  println!("cargo:rerun-if-changed=cubiomes_shim.c");
  println!("cargo:rerun-if-changed=vendor/cubiomes");
  println!("cargo:rerun-if-env-changed=CUBIOMES_CC");
  let mut b = cc::Build::new();
  if cfg!(windows) {
    let cc = std::env::var("CUBIOMES_CC").ok().or_else(|| {
      let p = r"C:\Program Files\LLVM\bin\clang-cl.exe";
      std::path::Path::new(p).is_file().then(|| p.to_string())
    }).unwrap_or_else(|| "clang-cl".into());
    b.compiler(cc);
    b.flag_if_supported("/clang:-O3");
  } else {
    b.flag_if_supported("-O3");
  }
  let mut files = vec![std::path::PathBuf::from("cubiomes_shim.c")];
  for e in walkdir(root) {
    if e.extension().is_some_and(|x| x == "c") { files.push(e); }
  }
  b.files(files)
    .include(root)
    .include(root.join("features"))
    .include(root.join("loot"))
    .define("NDEBUG", None)
    .warnings(false)
    .compile("cubiomes");
}

fn walkdir(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
  let mut out = vec![];
  if let Ok(rd) = std::fs::read_dir(dir) {
    for e in rd.flatten() {
      let p = e.path();
      if p.is_dir() { out.extend(walkdir(&p)); } else { out.push(p); }
    }
  }
  out.sort();
  out
}
