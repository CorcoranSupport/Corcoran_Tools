// Photo Resizer addon. JSZip and heic2any are loaded by the dashboard from addon.json "scripts".
export function mount(root) {
  root.innerHTML = `
        
        <div id="drop-zone">
            DRAG & DROP PHOTOS HERE<br><br>
            <span style="font-size: 13px; font-weight: normal; color: var(--text-muted);">(Supports .jpg, .jpeg, .png, .webp, .heic)</span>
        </div>

        <input type="file" id="file-input" multiple accept="image/jpeg, image/png, image/webp, .heic" style="display: none;">
        <button class="btn" id="select-btn">CLICK HERE TO SELECT FILES</button>

        <div class="folder-section">
            <label for="folder-path">ZIP Internal Folder / File Prefix:</label>
            <input type="text" id="folder-path" placeholder="e.g., Photos_Resized">
        </div>

        <div id="status">Ready. Select files or drop them above to begin.</div>
`;

      const dropZone = root.querySelector('#drop-zone');
      const fileInput = root.querySelector('#file-input');
      const selectBtn = root.querySelector('#select-btn');
      const folderInput = root.querySelector('#folder-path');
      const statusDiv = root.querySelector('#status');

      const TARGET_MIN_DIM = 1500;
      const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB
      let cleared = false; // set by the dashboard's Clear button: a batch still running stops

      const savedFolder = localStorage.getItem('photo_resizer_folder');
      folderInput.value = savedFolder ? savedFolder : 'Photos_Resized';

      folderInput.addEventListener('input', () => {
          localStorage.setItem('photo_resizer_folder', folderInput.value);
      });

      selectBtn.addEventListener('click', () => fileInput.click());
      dropZone.addEventListener('click', () => fileInput.click());

      dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('hover'); });
      dropZone.addEventListener('dragleave', () => dropZone.classList.remove('hover'));
      dropZone.addEventListener('drop', (e) => {
          e.preventDefault();
          dropZone.classList.remove('hover');
          if (e.dataTransfer.files.length > 0) handleFiles(e.dataTransfer.files);
      });

      fileInput.addEventListener('change', (e) => {
          if (e.target.files.length > 0) handleFiles(e.target.files);
      });

      async function handleFiles(files) {
          const validFiles = Array.from(files).filter(f => 
              f.type.match('image/jpeg') || 
              f.type.match('image/png') || 
              f.type.match('image/webp') ||
              f.name.toLowerCase().endsWith('.heic')
          );
        
          if (validFiles.length === 0) {
              statusDiv.innerText = "No valid .jpg, .jpeg, .png, .webp, or .heic image formats detected.";
              return;
          }

          selectBtn.disabled = true;
          const cleanPrefix = folderInput.value.replace(/[^a-zA-Z0-9_\-]/g, '') || 'Photos_Resized';
          const processedImages = [];

          for (let i = 0; i < validFiles.length; i++) {
              if (cleared) return;
              let file = validFiles[i];
              statusDiv.innerText = `Processing image [${i + 1}/${validFiles.length}]: ${file.name}...`;

              try {
                  let isHeic = file.name.toLowerCase().endsWith('.heic');
                  let targetFileName = file.name;
                  let imageToLoad = file;

                  if (isHeic) {
                      statusDiv.innerText = `Converting HEIC format to raw canvas [${i + 1}/${validFiles.length}]: ${file.name}...`;
                      const convertedBlob = await heic2any({
                          blob: file,
                          toType: "image/jpeg",
                          quality: 0.95
                      });
                      imageToLoad = convertedBlob;
                      targetFileName = targetFileName.replace(/\.heic$/i, '.jpg');
                      if (!targetFileName.toLowerCase().endsWith('.jpg')) {
                          targetFileName += '.jpg';
                      }
                  }

                  const img = await loadImage(imageToLoad);
                  let width = img.width;
                  let height = img.height;
                  let newWidth = width;
                  let newHeight = height;
                
                  const isWebp = file.type.match('image/webp');
                  let needsProcessing = isWebp || isHeic; 

                  if (isWebp) {
                      targetFileName = targetFileName.replace(/\.webp$/i, '.jpg');
                      if (!targetFileName.toLowerCase().endsWith('.jpg')) {
                          targetFileName += '.jpg';
                      }
                  }

                  const minDim = Math.min(width, height);
                  if (minDim < TARGET_MIN_DIM) {
                      const scale = TARGET_MIN_DIM / minDim;
                      newWidth = Math.round(width * scale);
                      newHeight = Math.round(height * scale);
                      needsProcessing = true;
                  }

                  if (file.size >= MAX_FILE_SIZE) {
                      needsProcessing = true;
                  }

                  let finalBlob;

                  if (needsProcessing) {
                      const canvas = document.createElement('canvas');
                      canvas.width = newWidth;
                      canvas.height = newHeight;
                      const ctx = canvas.getContext('2d');
                      ctx.imageSmoothingEnabled = true;
                      ctx.imageSmoothingQuality = 'high';
                      ctx.drawImage(img, 0, 0, newWidth, newHeight);

                      let quality = 0.95;
                      do {
                          finalBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
                          if (finalBlob.size < MAX_FILE_SIZE || quality <= 0.4) break;
                          quality -= 0.1;
                      } while (quality >= 0.4);

                      // Re-encoded output is always JPEG, so the extension must match (e.g. .png -> .jpg).
                      if (!/\.jpe?g$/i.test(targetFileName)) {
                          targetFileName = targetFileName.replace(/\.[^.\/\\]+$/, '') + '.jpg';
                      }
                  } else {
                      finalBlob = file;
                  }

                  processedImages.push({ name: targetFileName, blob: finalBlob });

              } catch (err) {
                  statusDiv.innerText = `Error processing ${file.name}: ${err.message}`;
                  selectBtn.disabled = false;
                  return;
              }
          }

          if (cleared) return;
          if (processedImages.length === 1) {
              statusDiv.innerText = "Downloading processed image...";
              const targetName = cleanPrefix ? `${cleanPrefix}_${processedImages[0].name}` : processedImages[0].name;
              triggerDownload(processedImages[0].blob, targetName);
              statusDiv.innerText = `Done! Successfully downloaded "${targetName}".`;
          } else {
              statusDiv.innerText = "Compiling image batch into ZIP archive...\n(This might take a second for large files)";
            
              const zip = new JSZip();
              const imgFolder = zip.folder(cleanPrefix);
            
              processedImages.forEach(imgData => {
                  imgFolder.file(imgData.name, imgData.blob);
              });

              const zipContent = await zip.generateAsync({ type: "blob" });
              triggerDownload(zipContent, `${cleanPrefix}.zip`);
            
              statusDiv.innerText = `Done! All ${processedImages.length} images compiled and downloaded inside "${cleanPrefix}.zip".`;
          }
        
          selectBtn.disabled = false;
      }

      function loadImage(fileOrBlob) {
          return new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = (e) => {
                  const img = new Image();
                  img.onload = () => resolve(img);
                  img.onerror = () => reject(new Error("Failed to parse image data framework structures."));
                  img.src = e.target.result;
              };
              reader.readAsDataURL(fileOrBlob);
          });
      }

      function triggerDownload(blob, filename) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
      }

      // Clear: the dashboard mounts a fresh copy; this forgets the remembered folder name too.
      return {
          onReset() {
              cleared = true;
              localStorage.removeItem('photo_resizer_folder');
          }
      };
}