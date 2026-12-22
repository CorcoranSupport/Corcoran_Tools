// VCard Convert Tool addon.
export function mount(root) {
  root.innerHTML = `
        <h2 style="margin-top:0; font-size: 24px; color: var(--text-main);">VCard to CSV Converter</h2>
        <p style="color: var(--text-muted); margin-bottom: 20px;">Drag & drop your .vcf file to preview and convert.</p>
        
        <div id="vcard-drop-zone">
            <div style="font-size: 32px; margin-bottom: 10px;">📇</div>
            DRAG & DROP .VCF FILE HERE<br><br>
            <span style="font-size: 13px; font-weight: normal; color: var(--text-muted);">or click to browse local files</span>
            <div id="vcard-file-info" style="display: none; margin-top: 15px; color: var(--accent-teal); font-weight: bold;"></div>
        </div>

        <input type="file" id="vcard-file-input" accept=".vcf,.vcard" style="display: none;">

        <div class="form-group" style="display: flex; gap: 20px; flex-wrap: wrap; margin-bottom: 20px; justify-content: center;">
            <label class="checkbox-label">
                <input type="checkbox" id="vcard-flatten-chk" checked>
                Flatten structured fields (N, ADR, ORG)
            </label>
            <label class="checkbox-label">
                <input type="checkbox" id="vcard-custom-chk" checked>
                Include custom/X- fields
            </label>
        </div>

        <div id="vcard-preview-section" style="display: none; margin-top: 25px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; flex-wrap: wrap; gap: 10px;">
                <h3 style="margin: 0; font-size: 18px; color: var(--text-main);">Data Preview</h3>
                <div>
                    <span id="vcard-contact-count" style="background: var(--accent-teal); color: white; padding: 4px 10px; border-radius: 12px; font-size: 12px; font-weight: bold;">0 contacts</span>
                    <span id="vcard-field-count" style="background: var(--border-color); color: var(--text-main); padding: 4px 10px; border-radius: 12px; font-size: 12px; font-weight: bold; margin-left: 5px;">0 fields</span>
                </div>
            </div>
            <div class="table-container">
                <table id="vcard-preview-table">
                    <thead><tr id="vcard-table-header"></tr></thead>
                    <tbody id="vcard-table-body"></tbody>
                </table>
            </div>
        </div>

        <button class="btn btn-teal" id="vcard-convert-btn" disabled>Convert to CSV</button>
        <button class="btn btn-teal" id="vcard-download-btn" style="display: none;">Download CSV</button>
        
        <div id="vcard-status">Ready. Select a .vcf or .vcard file to begin.</div>
`;

      const vcardDropZone = root.querySelector('#vcard-drop-zone');
      const vcardFileInput = root.querySelector('#vcard-file-input');
      const vcardFileInfo = root.querySelector('#vcard-file-info');
      const vcardFlattenChk = root.querySelector('#vcard-flatten-chk');
      const vcardCustomChk = root.querySelector('#vcard-custom-chk');
      const vcardConvertBtn = root.querySelector('#vcard-convert-btn');
      const vcardDownloadBtn = root.querySelector('#vcard-download-btn');
      const vcardPreviewSection = root.querySelector('#vcard-preview-section');
      const vcardContactCount = root.querySelector('#vcard-contact-count');
      const vcardFieldCount = root.querySelector('#vcard-field-count');
      const vcardTableHeader = root.querySelector('#vcard-table-header');
      const vcardTableBody = root.querySelector('#vcard-table-body');
      const vcardStatus = root.querySelector('#vcard-status');

      let parsedContacts = [];
      let csvData = '';

      const getVCardOptions = () => ({
          flattenStructured: vcardFlattenChk.checked,
          includeCustom: vcardCustomChk.checked
      });

      // --- Parser Engine ---
      function parseVCard(vcardText) {
          const contacts = [];
          const lines = vcardText.split(/\r?\n/);
          let currentContact = null;
          let currentProperty = null;
          let currentValue = '';
          let inMultiline = false;

          for (let i = 0; i < lines.length; i++) {
              let line = lines[i];

              if (inMultiline && (line.startsWith(' ') || line.startsWith('\t'))) {
                  currentValue += '\n' + line.substring(1);
                  continue;
              } else if (inMultiline) {
                  if (currentContact && currentProperty) {
                      addPropertyValue(currentContact, currentProperty, currentValue);
                  }
                  inMultiline = false;
                  currentProperty = null;
                  currentValue = '';
              }

              if (line === 'BEGIN:VCARD') {
                  currentContact = {};
              } else if (line === 'END:VCARD') {
                  if (currentContact) {
                      contacts.push(currentContact);
                  }
                  currentContact = null;
              } else if (currentContact && line.includes(':')) {
                  const colonIndex = line.indexOf(':');
                  const propLine = line.substring(0, colonIndex);
                  const value = line.substring(colonIndex + 1);
                  const propName = propLine.split(';')[0].toUpperCase();

                  currentProperty = propName;
                  currentValue = value;

                  if (i + 1 < lines.length && (lines[i + 1].startsWith(' ') || lines[i + 1].startsWith('\t'))) {
                      inMultiline = true;
                  } else {
                      addPropertyValue(currentContact, currentProperty, currentValue);
                      currentProperty = null;
                      currentValue = '';
                  }
              }
          }
          return contacts;
      }

      function addPropertyValue(contact, propName, value) {
          value = value.replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/g, '\n').replace(/\\:/g, ':').replace(/\\\\/g, '\\');
          if (!contact[propName]) contact[propName] = [];
          contact[propName].push(value);
      }

      function flattenContact(contact, options) {
          const flat = {};
          const flattenStructured = options.flattenStructured;
          const includeCustom = options.includeCustom;

          const addField = (key, value) => {
              if (value === null || value === undefined || value === '') return;
              if (flat[key]) flat[key] = flat[key] + '; ' + value;
              else flat[key] = value;
          };

          Object.keys(contact).forEach(propName => {
              const values = contact[propName];
              if (!Array.isArray(values)) return;
              if (!includeCustom && propName.startsWith('X-')) return;

              if (flattenStructured && ['N', 'ADR', 'ORG'].includes(propName)) {
                  values.forEach((v, idx) => {
                      const parts = v.split(';').map(p => p.trim());
                      if (propName === 'N') {
                          const labels = ['Family Name', 'Given Name', 'Middle Name', 'Name Prefix', 'Name Suffix'];
                          parts.forEach((part, pi) => { if (part) addField(`${labels[pi]}`, part); });
                      } else if (propName === 'ADR') {
                          const labels = ['PO Box', 'Extended Address', 'Street', 'City', 'Region', 'Postal Code', 'Country'];
                          parts.forEach((part, pi) => { if (part) addField(`Address ${labels[pi]}`, part); });
                      } else if (propName === 'ORG') {
                          const labels = ['Organization', 'Department', 'Title'];
                          parts.forEach((part, pi) => { if (part) addField(`${labels[pi]}`, part); });
                      }
                  });
              } else if (propName === 'TEL') {
                  values.forEach(v => addField('Phone', v));
              } else if (propName === 'EMAIL') {
                  values.forEach(v => addField('Email', v));
              } else if (propName === 'ADR' && !flattenStructured) {
                  values.forEach(v => addField('Address', v));
              } else if (propName === 'PHOTO' || propName === 'LOGO' || propName === 'SOUND' || propName === 'KEY') {
                  values.forEach(() => addField(propName, 'Yes (binary data)'));
              } else {
                  values.forEach(v => addField(propName, v));
              }
          });
          return flat;
      }

      function contactsToCSV(contacts, options) {
          if (contacts.length === 0) return '';
          const flatContacts = contacts.map(c => flattenContact(c, options));
          const headers = new Set();
          flatContacts.forEach(c => Object.keys(c).forEach(k => headers.add(k)));

          const priorityOrder = [
              'FN', 'Family Name', 'Given Name', 'Middle Name', 'Name Prefix', 'Name Suffix',
              'NICKNAME', 'PHOTO', 'BDAY', 'ANNIVERSARY', 'GENDER',
              'Address PO Box', 'Address Extended Address', 'Address Street', 'Address City', 'Address Region', 'Address Postal Code', 'Address Country',
              'Phone', 'Email',
              'Organization', 'Department', 'Title',
              'TITLE', 'ROLE', 'URL', 'NOTE', 'CATEGORIES', 'PRODID', 'REV', 'UID', 'KEY', 'LOGO', 'SOUND', 'FBURL', 'CALADRURI', 'CALURI', 'XML', 'CLIENTPIDMAP'
          ];

          const sortedHeaders = [...headers].sort((a, b) => {
              const ai = priorityOrder.indexOf(a);
              const bi = priorityOrder.indexOf(b);
              if (ai !== -1 && bi !== -1) return ai - bi;
              if (ai !== -1) return -1;
              if (bi !== -1) return 1;
              return a.localeCompare(b);
          });

          const escapeCSV = (val) => {
              if (val === null || val === undefined) return '';
              const str = String(val);
              if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
                  return '"' + str.replace(/"/g, '""') + '"';
              }
              return str;
          };

          const rows = [sortedHeaders.map(escapeCSV).join(',')];
          flatContacts.forEach(contact => {
              rows.push(sortedHeaders.map(h => escapeCSV(contact[h])).join(','));
          });

          return rows.join('\n');
      }

      function generatePreviewTable(contacts, options) {
          if (contacts.length === 0) return;
          const flatContacts = contacts.map(c => flattenContact(c, options));
          const headers = new Set();
          flatContacts.forEach(c => Object.keys(c).forEach(k => headers.add(k)));

          const priorityOrder = [
              'FN', 'Family Name', 'Given Name', 'Middle Name', 'Name Prefix', 'Name Suffix',
              'NICKNAME', 'PHOTO', 'BDAY', 'ANNIVERSARY', 'GENDER',
              'Address PO Box', 'Address Extended Address', 'Address Street', 'Address City', 'Address Region', 'Address Postal Code', 'Address Country',
              'Phone', 'Email',
              'Organization', 'Department', 'Title',
              'TITLE', 'ROLE', 'URL', 'NOTE', 'CATEGORIES', 'PRODID', 'REV', 'UID', 'X-'
          ];

          const sortedHeaders = [...headers].sort((a, b) => {
              const ai = priorityOrder.findIndex(p => a === p || a.startsWith(p + '_') || a.startsWith(p));
              const bi = priorityOrder.findIndex(p => b === p || b.startsWith(p + '_') || b.startsWith(p));
              if (ai !== -1 && bi !== -1) return ai - bi;
              if (ai !== -1) return -1;
              if (bi !== -1) return 1;
              return a.localeCompare(b);
          });

          vcardTableHeader.innerHTML = sortedHeaders.map(h => `<th title="${h}">${h}</th>`).join('');
          vcardTableBody.innerHTML = flatContacts.slice(0, 20).map(contact => {
              return '<tr>' + sortedHeaders.map(h => {
                  const val = contact[h];
                  return `<td title="${val ? String(val).replace(/"/g, '&quot;') : ''}">${val ? val : '<span class="empty-cell">—</span>'}</td>`;
              }).join('') + '</tr>';
          }).join('');

          vcardFieldCount.textContent = `${sortedHeaders.length} fields`;
      }

      // --- Interaction Handlers ---
      vcardDropZone.addEventListener('dragover', (e) => { e.preventDefault(); vcardDropZone.classList.add('hover'); });
      vcardDropZone.addEventListener('dragleave', () => vcardDropZone.classList.remove('hover'));
      vcardDropZone.addEventListener('drop', (e) => {
          e.preventDefault(); vcardDropZone.classList.remove('hover');
          if (e.dataTransfer.files.length > 0) handleVCardFiles(e.dataTransfer.files);
      });
      vcardDropZone.addEventListener('click', () => vcardFileInput.click());
      vcardFileInput.addEventListener('change', (e) => { if (e.target.files.length > 0) handleVCardFiles(e.target.files); });

      [vcardFlattenChk, vcardCustomChk].forEach(el => {
          el.addEventListener('change', () => {
              if (parsedContacts.length > 0) {
                  generatePreviewTable(parsedContacts, getVCardOptions());
                  csvData = contactsToCSV(parsedContacts, getVCardOptions());
              }
          });
      });

      function handleVCardFiles(files) {
          const file = files[0];
          if (!file.name.toLowerCase().endsWith('.vcf') && !file.name.toLowerCase().endsWith('.vcard') && file.type !== 'text/vcard') {
              vcardStatus.innerText = 'Error: Please select a valid .vcf or .vcard file.';
              vcardStatus.style.color = "red";
              return;
          }

          vcardFileInfo.style.display = 'block';
          vcardFileInfo.innerText = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
          vcardConvertBtn.disabled = false;
          vcardConvertBtn.style.display = 'block';
          vcardDownloadBtn.style.display = 'none';
          vcardStatus.innerText = 'Parsing file framework...';
          vcardStatus.style.color = "var(--text-muted)";

          const reader = new FileReader();
          reader.onload = (e) => {
              try {
                  parsedContacts = parseVCard(e.target.result);
                  if (parsedContacts.length === 0) {
                      vcardStatus.innerText = 'No valid contacts found in the vCard file.';
                      vcardStatus.style.color = "red";
                      vcardConvertBtn.disabled = true;
                      return;
                  }
                  vcardContactCount.textContent = `${parsedContacts.length} contact${parsedContacts.length !== 1 ? 's' : ''}`;
                  generatePreviewTable(parsedContacts, getVCardOptions());
                  vcardPreviewSection.style.display = 'block';
                  vcardStatus.innerText = `Successfully parsed ${parsedContacts.length} contact(s). Preview available above. Click 'Convert to CSV' to proceed.`;
                  vcardStatus.style.color = "var(--accent-teal)";
              } catch (err) {
                  vcardStatus.innerText = 'Error parsing vCard: ' + err.message;
                  vcardStatus.style.color = "red";
                  vcardConvertBtn.disabled = true;
              }
          };
          reader.readAsText(file);
      }

      vcardConvertBtn.addEventListener('click', () => {
          csvData = contactsToCSV(parsedContacts, getVCardOptions());
          vcardConvertBtn.style.display = 'none';
          vcardDownloadBtn.style.display = 'block';
          vcardStatus.innerText = 'CSV generated successfully! Click Download to save locally.';
          vcardStatus.style.color = "var(--accent-teal)";
      });

      vcardDownloadBtn.addEventListener('click', () => {
          const blob = new Blob(["\ufeff" + csvData], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'contacts_converted.csv';
          a.click();
          URL.revokeObjectURL(url);
      });

  // Reset the UI whenever the dashboard closes the modal.
  return {
    onClose() {
      vcardFileInput.value = '';
      parsedContacts = [];
      vcardPreviewSection.style.display = 'none';
      vcardFileInfo.style.display = 'none';
      vcardConvertBtn.disabled = true;
      vcardConvertBtn.style.display = 'block';
      vcardDownloadBtn.style.display = 'none';
      vcardStatus.innerText = 'Ready. Select a .vcf or .vcard file to begin.';
      vcardStatus.style.color = 'var(--text-muted)';
    },
  };
}
