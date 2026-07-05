// ==================== FIREBASE STORAGE HELPER ====================
const LARA_STORAGE = (function () {
    let storageAvailable = false, storage = null;
    try { if (typeof firebase !== 'undefined' && firebase.storage) { storage = firebase.storage(); storageAvailable = true; } } catch(e) {}
    async function uploadImage(base64Data, folder = 'lipstick-finder/', fileName = null) {
        if (!fileName) fileName = 'img_' + Date.now() + '_' + Math.random().toString(36).substr(2,8);
        if (folder && !folder.endsWith('/')) folder += '/';
        const fullPath = folder + fileName + '.jpg';
        if (!storageAvailable || !storage) return base64Data.length > 500000 ? base64Data.substring(0,500000) : base64Data;
        try {
            const blob = (() => {
                let base64Clean = base64, mimeType = 'image/jpeg';
                if (base64.startsWith('data:')) {
                    const matches = base64.match(/^data:([a-zA-Z0-9/+\-.]+);base64,(.+)$/);
                    if (matches && matches.length === 3) { mimeType = matches[1]; base64Clean = matches[2]; }
                    else base64Clean = base64.split(',')[1] || base64;
                }
                const byteChars = atob(base64Clean), byteArrays = [], sliceSize = 512;
                for (let offset = 0; offset < byteChars.length; offset += sliceSize) {
                    const slice = byteChars.slice(offset, offset + sliceSize), byteNumbers = new Array(slice.length);
                    for (let i = 0; i < slice.length; i++) byteNumbers[i] = slice.charCodeAt(i);
                    byteArrays.push(new Uint8Array(byteNumbers));
                }
                return new Blob(byteArrays, { type: mimeType });
            })();
            const uploadTask = await storage.ref(fullPath).put(blob, { contentType: 'image/jpeg' });
            return await uploadTask.ref.getDownloadURL();
        } catch(e) { return base64Data.length > 500000 ? base64Data.substring(0,500000) : base64Data; }
    }
    async function deleteImage(url) {
        if (!storageAvailable || !storage || !url) return false;
        try {
            if (url.includes('firebasestorage.googleapis.com')) {
                const pathMatch = url.match(/\/o\/(.+?)\?/);
                if (pathMatch) { await storage.ref(decodeURIComponent(pathMatch[1])).delete(); return true; }
            }
            if (url.includes('lipstick-finder/')) { await storage.ref(url).delete(); return true; }
            return false;
        } catch(e) { return false; }
    }
    return { uploadImage, deleteImage, isAvailable: () => storageAvailable };
})();

// ==================== LIPSTICK FINDER (SHADE FINDER) ====================
(function () {
    'use strict';
    let currentStep = 1, customerName = '', customerPhone = '', capturedImageData = null;
    let detectedSkinTone = null, detectedUndertone = null, recommendedProducts = [], cameraStream = null, isInitialized = false;
    let overlay, modal, stepIndicator, stepContent, closeBtn;
    const SKIN_TONES = [
        { name: 'Very Fair', minL: 82, maxL: 100, hex: '#fdf0e3' },
        { name: 'Fair', minL: 72, maxL: 82, hex: '#f5dcc3' },
        { name: 'Light', minL: 60, maxL: 72, hex: '#e8c39e' },
        { name: 'Medium', minL: 46, maxL: 60, hex: '#c89460' },
        { name: 'Tan', minL: 34, maxL: 46, hex: '#a67044' },
        { name: 'Deep', minL: 22, maxL: 34, hex: '#6b3f2b' },
        { name: 'Dark', minL: 0, maxL: 22, hex: '#3d1f14' }
    ];
    function init() { if(isInitialized) return; injectModal(); cacheElements(); bindEvents(); injectHeroButton(); isInitialized = true; }
    function injectModal() {
        const html = `<div class="lsf-overlay" id="lsfOverlay"><div class="lsf-modal"><button class="lsf-close" id="lsfClose">×</button><div class="lsf-step-indicator" id="lsfStepIndicator"><span class="lsf-step" data-step="1">1</span><span class="lsf-step-line"></span><span class="lsf-step" data-step="2">2</span><span class="lsf-step-line"></span><span class="lsf-step" data-step="3">3</span><span class="lsf-step-line"></span><span class="lsf-step" data-step="4">4</span></div><div class="lsf-step-content" id="lsfStepContent"></div></div></div>`;
        const container = document.createElement('div'); container.innerHTML = html; document.body.appendChild(container.firstElementChild);
    }
    function injectHeroButton() {
        const heroSection = document.querySelector('.hero'); if(!heroSection || document.getElementById('lsfHeroBtn')) return;
        const btnContainer = document.createElement('div'); btnContainer.style.cssText = 'text-align:center;margin-top:24px;';
        btnContainer.innerHTML = `<button id="lsfHeroBtn" class="lsf-btn lsf-btn-primary" style="max-width:380px;width:auto;display:inline-flex;"><i class="fas fa-magic"></i> Find Your Perfect Lipstick Shade ✨</button>`;
        heroSection.appendChild(btnContainer);
        document.getElementById('lsfHeroBtn').addEventListener('click', openFinder);
    }
    function cacheElements() { overlay = document.getElementById('lsfOverlay'); modal = overlay?.querySelector('.lsf-modal'); stepIndicator = document.getElementById('lsfStepIndicator'); stepContent = document.getElementById('lsfStepContent'); closeBtn = document.getElementById('lsfClose'); }
    function bindEvents() {
        if(closeBtn) closeBtn.addEventListener('click', closeFinder);
        if(overlay) overlay.addEventListener('click', e => { if(e.target === overlay) closeFinder(); });
        document.addEventListener('keydown', e => { if(e.key === 'Escape' && overlay?.classList.contains('active')) closeFinder(); });
    }
    function openFinder() { resetState(); overlay?.classList.add('active'); renderStep(1); document.body.style.overflow = 'hidden'; }
    function closeFinder() { stopCamera(); overlay?.classList.remove('active'); document.body.style.overflow = ''; setTimeout(resetState, 400); }
    function resetState() { currentStep = 1; customerName = ''; customerPhone = ''; capturedImageData = null; detectedSkinTone = null; detectedUndertone = null; recommendedProducts = []; stopCamera(); }
    function stopCamera() { if(cameraStream) { cameraStream.getTracks().forEach(t => t.stop()); cameraStream = null; } }
    function renderStep(step) { currentStep = step; updateStepIndicator(step); switch(step) { case 1: renderStep1(); break; case 2: renderStep2(); break; case 3: renderStep3(); break; case 4: renderStep4(); break; } if(modal) modal.scrollTop = 0; }
    function updateStepIndicator(activeStep) {
        if(!stepIndicator) return;
        stepIndicator.querySelectorAll('.lsf-step').forEach((s,i) => { const num = parseInt(s.dataset.step); s.classList.remove('active','completed'); if(num<activeStep) s.classList.add('completed'); if(num===activeStep) s.classList.add('active'); });
        stepIndicator.querySelectorAll('.lsf-step-line').forEach((l,i) => { l.classList.remove('completed'); if(i+1<activeStep) l.classList.add('completed'); });
    }
    function renderStep1() {
        stepContent.innerHTML = `<div class="lsf-step-body"><h2>✨ Find Your Perfect Lipstick Shade</h2><p style="color:#666;margin-bottom:24px;">Let our AI analyze your skin tone and recommend the best lipsticks for you.</p><div class="lsf-form-group"><label>Full Name *</label><input type="text" id="lsfName" placeholder="Enter your full name" maxlength="100" value="${escapeAttr(customerName)}" /><small id="lsfNameError" style="color:#c0392b;display:none;">Please enter your name.</small></div><div class="lsf-form-group"><label>Phone Number *</label><input type="tel" id="lsfPhone" placeholder="e.g., +94 77 123 4567" maxlength="20" value="${escapeAttr(customerPhone)}" /><small id="lsfPhoneError" style="color:#c0392b;display:none;">Please enter your phone number.</small></div><button class="lsf-btn lsf-btn-primary" id="lsfStep1Next">Continue <i class="fas fa-arrow-right"></i></button></div>`;
        document.getElementById('lsfStep1Next').addEventListener('click', handleStep1);
        document.getElementById('lsfName').addEventListener('keypress', e => { if(e.key==='Enter') document.getElementById('lsfPhone').focus(); });
        document.getElementById('lsfPhone').addEventListener('keypress', e => { if(e.key==='Enter') handleStep1(); });
        setTimeout(() => document.getElementById('lsfName').focus(), 300);
    }
    function handleStep1() {
        const name = document.getElementById('lsfName').value.trim(), phone = document.getElementById('lsfPhone').value.trim();
        const nameErr = document.getElementById('lsfNameError'), phoneErr = document.getElementById('lsfPhoneError');
        let valid = true;
        if(!name) { nameErr.style.display='block'; valid=false; } else nameErr.style.display='none';
        if(!phone) { phoneErr.style.display='block'; valid=false; } else phoneErr.style.display='none';
        if(!valid) return;
        customerName=name; customerPhone=phone;
        saveCustomerData(name,phone);
        renderStep(2);
    }
    async function saveCustomerData(name,phone) { try { if(typeof db!=='undefined') await db.collection('lipstickCustomers').add({name,phone,createdAt:firebase.firestore.FieldValue.serverTimestamp()}); } catch(e) {} }
    function renderStep2() {
        stepContent.innerHTML = `<div class="lsf-step-body"><h2>📷 Capture Your Photo</h2><p style="color:#666;margin-bottom:16px;">Take a selfie or upload a photo for skin tone analysis.</p><div class="lsf-photo-options" id="lsfPhotoOptions"><button class="lsf-photo-option" id="lsfCameraBtn"><i class="fas fa-camera" style="font-size:2rem;"></i><span>Take Photo</span></button><button class="lsf-photo-option" id="lsfUploadBtn"><i class="fas fa-folder-open" style="font-size:2rem;"></i><span>Upload Photo</span></button></div><input type="file" id="lsfFileInput" accept="image/*" capture="user" style="display:none;" /><div class="lsf-camera-container hidden" id="lsfCameraContainer"><video id="lsfCameraVideo" autoplay playsinline muted></video><canvas id="lsfCameraCanvas" style="display:none;"></canvas><button class="lsf-btn lsf-btn-secondary" id="lsfCaptureBtn" style="margin:0 auto;"><i class="fas fa-camera"></i> Capture</button></div><div class="lsf-preview-container hidden" id="lsfPreviewContainer"><img id="lsfPreviewImage" src="" alt="Preview" /><div style="display:flex;gap:10px;justify-content:center;margin-top:14px;flex-wrap:wrap;"><button class="lsf-btn lsf-btn-secondary" id="lsfRetakeBtn"><i class="fas fa-redo"></i> Retake</button><button class="lsf-btn lsf-btn-primary" id="lsfStep2Next">Continue <i class="fas fa-arrow-right"></i></button></div></div><small id="lsfPhotoError" style="color:#c0392b;display:none;text-align:center;margin-top:8px;">Please capture or upload a photo first.</small></div>`;
        bindStep2Events();
    }
    function bindStep2Events() {
        const photoOpts = document.getElementById('lsfPhotoOptions'), camCont = document.getElementById('lsfCameraContainer'), prevCont = document.getElementById('lsfPreviewContainer');
        document.getElementById('lsfCameraBtn').addEventListener('click', () => openCamera(photoOpts, camCont, prevCont));
        document.getElementById('lsfUploadBtn').addEventListener('click', () => document.getElementById('lsfFileInput').click());
        document.getElementById('lsfFileInput').addEventListener('change', e => { const f=e.target.files[0]; if(!f) return; const r=new FileReader(); r.onload=ev=>{capturedImageData=ev.target.result; showPreview(ev.target.result,photoOpts,camCont,prevCont); stopCamera();}; r.readAsDataURL(f); });
        document.getElementById('lsfCaptureBtn').addEventListener('click', () => captureFromCamera(photoOpts, camCont, prevCont));
        document.getElementById('lsfRetakeBtn').addEventListener('click', () => { capturedImageData=null; prevCont.classList.add('hidden'); photoOpts.classList.remove('hidden'); camCont.classList.add('hidden'); document.getElementById('lsfPhotoError').style.display='none'; stopCamera(); });
        document.getElementById('lsfStep2Next').addEventListener('click', () => { if(!capturedImageData) { document.getElementById('lsfPhotoError').style.display='block'; return; } document.getElementById('lsfPhotoError').style.display='none'; stopCamera(); renderStep(3); startAnalysis(); });
    }
    async function openCamera(photoOpts, camCont, prevCont) { stopCamera(); try { cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false }); document.getElementById('lsfCameraVideo').srcObject = cameraStream; photoOpts.classList.add('hidden'); camCont.classList.remove('hidden'); prevCont.classList.add('hidden'); capturedImageData=null; document.getElementById('lsfPhotoError').style.display='none'; } catch(e) { alert('Camera access denied. Please upload a photo.'); } }
    function captureFromCamera(photoOpts, camCont, prevCont) { const video = document.getElementById('lsfCameraVideo'), canvas = document.getElementById('lsfCameraCanvas'); canvas.width = video.videoWidth||640; canvas.height = video.videoHeight||640; canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height); capturedImageData = canvas.toDataURL('image/jpeg',0.85); showPreview(capturedImageData, photoOpts, camCont, prevCont); stopCamera(); }
    function showPreview(dataUrl, photoOpts, camCont, prevCont) { document.getElementById('lsfPreviewImage').src = dataUrl; photoOpts.classList.add('hidden'); camCont.classList.add('hidden'); prevCont.classList.remove('hidden'); document.getElementById('lsfPhotoError').style.display='none'; }
    function renderStep3() { stepContent.innerHTML = `<div class="lsf-step-body lsf-analyzing"><div class="lsf-spinner-container"><div class="lsf-spinner"></div><h3>Analyzing Your Skin Tone...</h3><p style="color:#888;">Our AI is detecting your perfect shade match</p><div class="lsf-progress-bar"><div class="lsf-progress-fill" id="lsfProgressFill"></div></div><small id="lsfAnalysisStatus" style="color:#aaa;">Sampling skin pixels...</small></div></div>`; }
    async function startAnalysis() {
        const fill = document.getElementById('lsfProgressFill'), status = document.getElementById('lsfAnalysisStatus');
        const upd = (p,m) => { if(fill) fill.style.width=p+'%'; if(status) status.textContent=m; };
        upd(10,'Loading image...'); await sleep(400);
        upd(25,'Sampling skin pixels...'); await sleep(500);
        const result = await analyzeSkinTone(capturedImageData); detectedSkinTone=result.skinTone; detectedUndertone=result.undertone; upd(45,'Skin tone: '+detectedSkinTone+' | Undertone: '+detectedUndertone); await sleep(600);
        upd(60,'Searching lipstick products...'); await sleep(500);
        recommendedProducts = await findBestMatches(detectedSkinTone, detectedUndertone); upd(85,'Finding best matches...'); await sleep(500);
        upd(95,'Finalizing...'); await sleep(300); upd(100,'Analysis complete!'); await sleep(400);
        await saveRecommendation(); renderStep(4);
    }
    function analyzeSkinTone(imageData) { return new Promise(resolve => { const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d'), img=new Image(); img.onload=()=>{ const maxDim=200; let w=img.width, h=img.height; const ratio=Math.min(maxDim/w, maxDim/h); w=Math.round(w*ratio); h=Math.round(h*ratio); canvas.width=w; canvas.height=h; ctx.drawImage(img,0,0,w,h); const sampleX=Math.floor(w*0.3), sampleY=Math.floor(h*0.25), sampleW=Math.floor(w*0.4), sampleH=Math.floor(h*0.45); const imgData=ctx.getImageData(sampleX,sampleY,sampleW,sampleH).data; let r=0,g=0,b=0,cnt=0; for(let i=0;i<imgData.length;i+=12){ const br=(imgData[i]+imgData[i+1]+imgData[i+2])/3; if(br<25||br>245) continue; r+=imgData[i]; g+=imgData[i+1]; b+=imgData[i+2]; cnt++; } if(cnt<10){ const fd=ctx.getImageData(0,0,w,h).data; r=0;g=0;b=0;cnt=0; for(let i=0;i<fd.length;i+=12){ const br=(fd[i]+fd[i+1]+fd[i+2])/3; if(br<20||br>250) continue; r+=fd[i]; g+=fd[i+1]; b+=fd[i+2]; cnt++; } } if(cnt===0) return resolve({skinTone:'Medium',undertone:'Neutral'}); const avgR=r/cnt, avgG=g/cnt, avgB=b/cnt; const hsl=rgbToHsl(avgR,avgG,avgB), lightness=hsl[2]*100; let skin='Medium'; SKIN_TONES.forEach(t=>{if(lightness>=t.minL&&lightness<t.maxL) skin=t.name;}); if(lightness>=100) skin='Very Fair'; if(lightness<0) skin='Dark'; const rb=avgR/(avgB||1); let undertone=rb>1.25?'Warm':rb<0.9?'Cool':'Neutral'; resolve({skinTone:skin,undertone}); }; img.onerror=()=>resolve({skinTone:'Medium',undertone:'Neutral'}); img.src=imageData; }); }
    function rgbToHsl(r,g,b){ r/=255;g/=255;b/=255; const mx=Math.max(r,g,b), mn=Math.min(r,g,b), l=(mx+mn)/2; let h=0,s=0; if(mx!==mn){ const d=mx-mn; s=l>0.5?d/(2-mx-mn):d/(mx+mn); switch(mx){ case r: h=((g-b)/d+(g<b?6:0))/6; break; case g: h=((b-r)/d+2)/6; break; case b: h=((r-g)/d+4)/6; break; } } return [h,s,l]; }
    async function findBestMatches(skinTone, undertone) {
        let prods = [];
        try { if(typeof db!=='undefined'){ const snap = await db.collection('products').where('category','==','Lipstick').get(); snap.forEach(d=>{ const data=d.data(); prods.push({id:d.id,name:data.name,price:data.price||0,image:data.image||'',colours:data.colours||[],description:data.description||''}); }); } } catch(e) {}
        if(!prods.length && typeof products!=='undefined') prods = products.filter(p=>p.category?.toLowerCase()==='lipstick');
        if(!prods.length) return [];
        const scored = prods.map(p=>{ let bestScore=0, bestShade=null; (p.colours||[]).forEach(c=>{ const shadeName=(typeof c==='object'?c.name:String(c)).toLowerCase(); const shadeHex=typeof c==='object'?c.hex:'#000000'; const sc=calcShadeScore(shadeName,shadeHex,skinTone,undertone); if(sc>bestScore){ bestScore=sc; bestShade=typeof c==='object'?c:{name:String(c),hex:'#000000'}; } }); if(!bestShade) { bestScore=3; bestShade={name:'Universal',hex:'#cc8899'}; } return {...p, matchScore:bestScore, bestShade, bestShadeScore:bestScore}; });
        return scored.sort((a,b)=>b.matchScore-a.matchScore).slice(0,6);
    }
    function calcShadeScore(shadeName, shadeHex, skinTone, undertone) {
        let score=3; const lower=shadeName.toLowerCase(); const hex=shadeHex.replace('#',''); const r=parseInt(hex.substring(0,2),16)||128,g=parseInt(hex.substring(2,4),16)||128,b=parseInt(hex.substring(4,6),16)||128; const hsl=rgbToHsl(r,g,b), hue=hsl[0]*360, sat=hsl[1]*100, light=hsl[2]*100;
        const isWarm = (hue>=0&&hue<=30)||(hue>=340); const isCool = hue>=270&&hue<=340; const isNeut = (!isWarm&&!isCool)||sat<20;
        const isNude = lower.includes('nude')||lower.includes('beige')||(sat<25&&light>40&&light<75);
        const isBerry = lower.includes('berry')||lower.includes('plum')||lower.includes('wine');
        const isRed = lower.includes('red')||lower.includes('crimson'); const isPink = lower.includes('pink')||lower.includes('rose');
        const combo = skinTone+'_'+undertone;
        const scoring = {
            'Very Fair_Cool': ()=> { if(isBerry)score+=3; if(isPink&&!isWarm)score+=2; if(isNude&&light>55)score+=1; },
            'Very Fair_Warm': ()=> { if(isNude&&light>55)score+=3; if(isPink&&isWarm)score+=2; },
            'Fair_Cool': ()=> { if(isBerry)score+=3; if(isPink)score+=2; if(isRed&&!isWarm)score+=2; },
            'Fair_Warm': ()=> { if(isPink&&isWarm)score+=3; if(isNude&&light>40)score+=2; },
            'Light_Cool': ()=> { if(isBerry)score+=3; if(isPink)score+=2; },
            'Light_Warm': ()=> { if(isRed&&isWarm)score+=3; if(isNude)score+=2; },
            'Medium_Cool': ()=> { if(isBerry)score+=3; if(isRed&&sat>40)score+=2; },
            'Medium_Warm': ()=> { if(isRed&&isWarm)score+=3; if(isNude&&light<65)score+=2; },
            'Tan_Cool': ()=> { if(isBerry)score+=3; if(isRed&&sat>45)score+=2; },
            'Tan_Warm': ()=> { if(isRed&&isWarm)score+=3; },
            'Deep_Cool': ()=> { if(isBerry)score+=3; if(isRed&&sat>50)score+=3; },
            'Deep_Warm': ()=> { if(isRed&&isWarm)score+=3; },
            'Dark_Cool': ()=> { if(isBerry)score+=3; if(isRed&&sat>45)score+=3; },
            'Dark_Warm': ()=> { if(isRed&&isWarm)score+=3; },
        };
        if(scoring[combo]) scoring[combo]();
        if(lower.includes('matte')) score+=1; if(lower.includes('cream')||lower.includes('satin')) score+=1;
        return Math.max(1,Math.min(5,score));
    }
    function renderStep4() {
        let html = '';
        if(!recommendedProducts.length) html=`<div class="lsf-error"><i class="fas fa-search"></i><h3>No lipstick products found</h3><p>Add lipstick products in the admin panel first.</p><button class="lsf-btn lsf-btn-primary" onclick="document.getElementById('lsfClose').click()" style="max-width:200px;margin:16px auto;">Close</button></div>`;
        else {
            html = `<div class="lsf-results-header"><h2>💄 Your Perfect Matches</h2><div style="margin-top:12px;"><span class="lsf-skin-badge"><span class="lsf-skin-dot" style="background:${getSkinHex(detectedSkinTone)};"></span>Skin: ${detectedSkinTone}</span><span class="lsf-skin-badge"><i class="fas fa-palette" style="color:#666;"></i> Undertone: ${detectedUndertone}</span></div></div><div class="lsf-results-grid">${recommendedProducts.map((p,i)=>renderCard(p,i)).join('')}</div><div style="text-align:center;margin-top:16px;"><button class="lsf-btn lsf-btn-secondary" id="lsfRestartBtn" style="max-width:200px;"><i class="fas fa-redo"></i> Try Again</button></div>`;
        }
        stepContent.innerHTML = `<div class="lsf-step-body">${html}</div>`;
        document.querySelectorAll('.lsf-add-cart-btn').forEach(btn=>btn.addEventListener('click', e=>{ e.stopPropagation(); const pid=btn.dataset.productId, sn=btn.dataset.shadeName, sh=btn.dataset.shadeHex; addToCartFromFinder(pid,{name:sn,hex:sh}); }));
        document.querySelectorAll('.lsf-view-btn').forEach(btn=>btn.addEventListener('click', e=>{ e.stopPropagation(); viewProduct(btn.dataset.productId); }));
        document.querySelectorAll('.lsf-result-card').forEach(c=>c.addEventListener('click',()=>viewProduct(c.dataset.productId)));
        const restart = document.getElementById('lsfRestartBtn'); if(restart) restart.addEventListener('click', ()=>{ resetState(); renderStep(1); });
    }
    function renderCard(p,i) { const score=p.matchScore||3; const stars='★'.repeat(score)+'☆'.repeat(5-score); const label=score>=5?'Perfect Match':score>=4?'Great Match':score>=3?'Good Match':'Fair Match'; const sname=p.bestShade?.name||'Universal', shex=p.bestShade?.hex||'#cc8899'; return `<div class="lsf-result-card" data-product-id="${escapeAttr(p.id)}" data-shade-name="${escapeAttr(sname)}" data-shade-hex="${escapeAttr(shex)}"><img src="${escapeAttr(p.image)}" alt="${escapeAttr(p.name)}" onerror="this.src='https://placehold.co/400x300/f8f8f8/ccc?text=No+Image'"><div class="lsf-result-info"><h4>${escapeHtml(p.name)}</h4><span class="lsf-shade-name"><span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${shex};vertical-align:middle;margin-right:6px;border:1px solid #ccc;"></span>${escapeHtml(sname)}</span><div class="lsf-stars">${stars}</div><span class="lsf-score-badge">${label}</span><div class="lsf-price">Rs. ${(p.price||0).toLocaleString()}</div></div><div class="lsf-result-actions"><button class="lsf-btn lsf-btn-primary lsf-add-cart-btn" data-product-id="${escapeAttr(p.id)}" data-shade-name="${escapeAttr(sname)}" data-shade-hex="${escapeAttr(shex)}"><i class="fas fa-cart-plus"></i> Add</button><button class="lsf-btn-outline lsf-view-btn" data-product-id="${escapeAttr(p.id)}"><i class="fas fa-eye"></i> View</button></div></div>`; }
    function addToCartFromFinder(productId, colour) { if(typeof addToCart==='function') { addToCart(productId, colour); showToastMsg('✅ Added to cart!'); } else if(typeof window.addToCart==='function') { window.addToCart(productId, colour); showToastMsg('✅ Added to cart!'); } else { if(typeof cart!=='undefined'&&Array.isArray(cart)){ const idx=cart.findIndex(i=>i.productId===productId&&JSON.stringify(i.colour)===JSON.stringify(colour)); if(idx>-1) cart[idx].quantity+=1; else cart.push({productId,colour,quantity:1}); if(typeof saveCartAndUpdate==='function') saveCartAndUpdate(); if(typeof updateCartCount==='function') updateCartCount(); showToastMsg('✅ Added to cart!'); } } }
    function viewProduct(productId) { if(typeof openProductModal==='function') openProductModal(productId); else if(typeof window.openProductModal==='function') window.openProductModal(productId); closeFinder(); }
    function showToastMsg(msg) { if(typeof showToast==='function') showToast(msg); else { const t=document.getElementById('toast'); if(t){ t.textContent=msg; t.classList.add('show'); clearTimeout(t._timer); t._timer=setTimeout(()=>t.classList.remove('show'),3000); } } }
    async function saveRecommendation() { try { let imgURL=capturedImageData; if(LARA_STORAGE?.isAvailable()&&capturedImageData) imgURL=await LARA_STORAGE.uploadImage(capturedImageData); if(typeof db!=='undefined') await db.collection('lipstickRecommendations').add({customerName,phone:customerPhone,imageURL:imgURL?.substring(0,1000)||'',skinTone:detectedSkinTone,undertone:detectedUndertone,recommendedProducts:recommendedProducts.slice(0,6).map(p=>({productId:p.productId,productName:p.name,shadeName:p.bestShade?.name||'',shadeHex:p.bestShade?.hex||'',score:p.matchScore||3,price:p.price||0})),createdAt:firebase.firestore.FieldValue.serverTimestamp()}); } catch(e) {} }
    function getSkinHex(t) { const found=SKIN_TONES.find(x=>x.name===t); return found?found.hex:'#c89460'; }
    function escapeHtml(s){ if(typeof s!=='string') return ''; const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }
    function escapeAttr(s){ if(typeof s!=='string') return ''; return s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
    function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', init); else init();
    window.LARAShadeFinder = { open: openFinder, close: closeFinder, init };
})();

// ==================== MAIN LARA SCRIPTS ====================
function escapeHtml(unsafe) {
    if (typeof unsafe !== 'string') return '';
    return unsafe.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}
function formatBotReply(text) {
    if (typeof text !== 'string') return '';
    let safe = escapeHtml(text);
    safe = safe.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/\n/g, '<br>');
    return safe;
}
function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function isNotBlank(str) {
    return typeof str === 'string' && str.trim().length > 0;
}
function sanitizeText(str) {
    if (typeof str !== 'string') return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.textContent.trim();
}

const firebaseConfig = {
    apiKey: "AIzaSyAOqKpGbesbgeAfA2J_QGfomjTiY_FIfnA",
    authDomain: "lara-f5aed.firebaseapp.com",
    projectId: "lara-f5aed",
    storageBucket: "lara-f5aed.firebasestorage.app",
    messagingSenderId: "942336215471",
    appId: "1:942336215471:web:7971423ac9d4cff776075a"
};
firebase.initializeApp(firebaseConfig);

const appCheck = firebase.appCheck();
appCheck.activate('6LcnnkUtAAAAACck-P6JXE9mITueAmhYUWCxYYkm', true);
if (window.location.hostname === 'localhost') {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
}

const db = firebase.firestore();

const EMAILJS_PUBLIC_KEY = 'W_o_RiuSlVn_zCxlp';
const EMAILJS_SERVICE_ID = 'service_jole3ot';
const EMAILJS_TEMPLATE_ID = 'template_n8pbmd8';
let emailJsReady = false;
if (EMAILJS_PUBLIC_KEY && EMAILJS_PUBLIC_KEY !== 'YOUR_EMAILJS_PUBLIC_KEY') {
    emailjs.init(EMAILJS_PUBLIC_KEY);
    emailJsReady = true;
}

let products = [];
let currentProduct = null;
let selectedColour = null;
let cart = [];
let categoriesSet = new Set();
let trainingData = [];
try {
    const rawCart = localStorage.getItem('lara_cart_v5');
    if (rawCart) {
        const parsed = JSON.parse(rawCart);
        if (Array.isArray(parsed)) {
            cart = parsed.filter(item => item && typeof item.productId === 'string' && typeof item.quantity === 'number' && item.quantity > 0);
        }
    }
} catch(e) {
    cart = [];
    localStorage.removeItem('lara_cart_v5');
}

const productGrid = document.getElementById('productGrid');
const searchInput = document.getElementById('searchInput');
const categoryFilter = document.getElementById('categoryFilter');
const cartSidebar = document.getElementById('cartSidebar');
const cartCountEl = document.getElementById('cartCount');
const cartItemsEl = document.getElementById('cartItems');
const cartTotalEl = document.getElementById('cartTotal');
const toastEl = document.getElementById('toast');
const modal = document.getElementById('productModal');

function showToast(msg) {
    toastEl.textContent = sanitizeText(msg);
    toastEl.classList.add('show');
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => toastEl.classList.remove('show'), 3000);
}

async function loadTrainingData() {
    try {
        const snap = await db.collection('chatbotTraining').get();
        trainingData = [];
        snap.forEach(doc => {
            const data = doc.data();
            trainingData.push({ id: doc.id, question: sanitizeText(data.question || ''), answer: sanitizeText(data.answer || ''), keywords: Array.isArray(data.keywords) ? data.keywords.map(k => sanitizeText(k)).filter(k => k.length > 0) : [], priority: sanitizeText(data.priority || 'normal') });
        });
    } catch(e) {}
}

function setupRealtimeProducts() {
    db.collection('products').orderBy('createdAt', 'desc').onSnapshot(snapshot => {
        products = [];
        categoriesSet.clear();
        snapshot.forEach(doc => {
            const data = doc.data();
            const sanitized = {
                id: doc.id,
                name: sanitizeText(data.name || 'Product'),
                category: sanitizeText(data.category || 'Beauty'),
                description: sanitizeText(data.description || 'Premium quality product.'),
                price: typeof data.price === 'number' && data.price >= 0 ? data.price : 0,
                image: typeof data.image === 'string' && data.image.length > 0 ? data.image : 'https://placehold.co/400x300/f8f8f8/ccc?text=No+Image',
                colours: Array.isArray(data.colours) ? data.colours.map(c => {
                    if (typeof c === 'object' && c !== null) return { name: sanitizeText(c.name || ''), hex: /^#[0-9a-fA-F]{3,6}$/.test(c.hex || '') ? c.hex : '#bcbcbc' };
                    return { name: sanitizeText(String(c)), hex: '#bcbcbc' };
                }) : [],
                createdAt: data.createdAt || null
            };
            products.push(sanitized);
            if (sanitized.category) categoriesSet.add(sanitized.category);
        });
        const currentCat = categoryFilter.value;
        categoryFilter.innerHTML = '<option value="all">All Categories</option>';
        [...categoriesSet].sort().forEach(cat => { categoryFilter.innerHTML += `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`; });
        if (currentCat && [...categoriesSet].includes(currentCat)) categoryFilter.value = currentCat;
        renderProducts();
        updateCartCount();
        renderCartItems();
    }, error => {
        productGrid.innerHTML = '<p style="text-align:center;">⚠️ Error loading products. Please refresh.</p>';
    });
}

function renderProducts() {
    const searchTerm = searchInput.value.toLowerCase().trim();
    const selectedCat = categoryFilter.value;
    let filtered = products.filter(p => {
        const matchSearch = p.name.toLowerCase().includes(searchTerm) || p.category.toLowerCase().includes(searchTerm) || p.description.toLowerCase().includes(searchTerm);
        const matchCat = selectedCat === 'all' || p.category === selectedCat;
        return matchSearch && matchCat;
    });
    if (filtered.length === 0) {
        productGrid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:50px;">😊 No products found.</div>';
        return;
    }
    let html = '';
    filtered.forEach(p => {
        const colours = p.colours || [];
        let previewHtml = '';
        if (colours.length) {
            previewHtml = '<div class="colours-preview">' + colours.slice(0,3).map(c => '<span class="mini-colour"><span class="mini-dot" style="background:'+escapeHtml(c.hex)+';"></span>'+escapeHtml(c.name)+'</span>').join('') + (colours.length>3 ? '<span class="mini-colour">+'+(colours.length-3)+'</span>':'') + '</div>';
        }
        html += '<div class="card" onclick="openProductModal(\''+escapeHtml(p.id)+'\')"><img src="'+escapeHtml(p.image)+'" alt="'+escapeHtml(p.name)+'" loading="lazy" onerror="this.src=\'https://placehold.co/400x300/f8f8f8/ccc?text=No+Image\'"><h3>'+escapeHtml(p.name)+'</h3><p><i class="fas fa-tag"></i> '+escapeHtml(p.category)+'</p><div class="price">Rs. '+p.price.toLocaleString()+'</div>'+previewHtml+'<button class="btn" onclick="event.stopPropagation();quickAddToCart(\''+escapeHtml(p.id)+'\')"><i class="fas fa-cart-plus"></i> Add to Cart</button></div>';
    });
    productGrid.innerHTML = html;
}

let searchDebounce;
searchInput.addEventListener('input', () => { searchInput.value = searchInput.value.replace(/<[^>]*>/g, ''); clearTimeout(searchDebounce); searchDebounce = setTimeout(renderProducts, 300); });
categoryFilter.addEventListener('change', renderProducts);

window.openProductModal = (productId) => {
    currentProduct = products.find(p => p.id === productId);
    if (!currentProduct) return;
    selectedColour = null;
    document.getElementById('modalImage').src = currentProduct.image || 'https://placehold.co/500x400/f8f8f8/ddd?text=No+Preview';
    document.getElementById('modalName').textContent = currentProduct.name;
    document.getElementById('modalPrice').textContent = currentProduct.price.toLocaleString();
    document.getElementById('modalCategory').textContent = '📂 ' + currentProduct.category;
    document.getElementById('modalDetails').textContent = currentProduct.description;
    const coloursDiv = document.getElementById('modalColours');
    coloursDiv.innerHTML = '';
    const colours = currentProduct.colours || [];
    if (colours.length === 0) {
        coloursDiv.innerHTML = '<span style="color:#6c6c6c;">No shade selection needed</span>';
    } else {
        colours.forEach(colour => {
            const chip = document.createElement('span');
            chip.className = 'colour-chip';
            chip.innerHTML = '<span class="dot" style="background:' + escapeHtml(colour.hex) + ';"></span>' + escapeHtml(colour.name);
            chip.onclick = () => {
                document.querySelectorAll('.colour-chip').forEach(c => c.classList.remove('selected'));
                chip.classList.add('selected');
                selectedColour = { name: colour.name, hex: colour.hex };
            };
            coloursDiv.appendChild(chip);
        });
    }
    modal.classList.add('show');
};
window.closeModal = () => { modal.classList.remove('show'); currentProduct = null; selectedColour = null; };
modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal.classList.contains('show')) closeModal(); });

window.quickAddToCart = (productId) => {
    const product = products.find(p => p.id === productId);
    if (!product) return;
    if ((product.colours || []).length > 0) { openProductModal(productId); showToast('✨ Please select a shade first'); return; }
    addToCart(productId, null);
};
window.addToCartFromModal = () => {
    if (!currentProduct) return;
    if ((currentProduct.colours || []).length > 0 && !selectedColour) { showToast('💄 Choose a colour before adding'); return; }
    addToCart(currentProduct.id, selectedColour);
    closeModal();
};
function addToCart(productId, colour) {
    const idx = cart.findIndex(item => item.productId === productId && JSON.stringify(item.colour) === JSON.stringify(colour));
    if (idx > -1) {
        if (cart[idx].quantity < 99) cart[idx].quantity += 1;
        else { showToast('⚠️ Maximum quantity reached (99)'); return; }
    } else {
        cart.push({ productId, colour, quantity: 1 });
    }
    saveCartAndUpdate();
    showToast('✓ Added to cart');
}
window.removeFromCart = (idx) => { if (idx >= 0 && idx < cart.length) { cart.splice(idx, 1); saveCartAndUpdate(); } };
window.changeQuantity = (idx, delta) => {
    if (idx >= 0 && idx < cart.length) {
        cart[idx].quantity += delta;
        if (cart[idx].quantity <= 0) cart.splice(idx, 1);
        else if (cart[idx].quantity > 99) { cart[idx].quantity = 99; showToast('⚠️ Maximum quantity is 99'); }
        saveCartAndUpdate();
    }
};
function saveCartAndUpdate() { try { localStorage.setItem('lara_cart_v5', JSON.stringify(cart)); } catch(e) {} updateCartCount(); renderCartItems(); }
function updateCartCount() { const count = cart.reduce((sum, item) => sum + item.quantity, 0); cartCountEl.textContent = count; }
function renderCartItems() {
    if (!cart.length) { cartItemsEl.innerHTML = '<p style="opacity:0.7;text-align:center;margin-top:20px;">🛒 Your cart is empty</p>'; cartTotalEl.textContent = '0.00'; return; }
    let html = '', totalCart = 0;
    cart.forEach((item, idx) => {
        const product = products.find(p => p.id === item.productId);
        if (!product) return;
        const price = product.price || 0;
        const subtotal = price * item.quantity;
        totalCart += subtotal;
        html += '<div class="cart-item"><h4 style="font-weight:600;">'+escapeHtml(product.name)+'</h4>'+(item.colour?'<p style="font-size:0.8rem;margin-top:4px;"><span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:'+escapeHtml(item.colour.hex)+';margin-right:6px;"></span>'+escapeHtml(item.colour.name)+'</p>':'')+'<p>Rs. '+price.toLocaleString()+' × '+item.quantity+' = <strong>Rs. '+subtotal.toLocaleString()+'</strong></p><div style="display:flex;gap:8px;margin-top:10px;"><button class="qty-btn" onclick="changeQuantity('+idx+',-1)">−</button><span style="padding:0 6px;">'+item.quantity+'</span><button class="qty-btn" onclick="changeQuantity('+idx+',1)">+</button><button class="remove-btn" onclick="removeFromCart('+idx+')"><i class="fas fa-trash-alt"></i> Remove</button></div></div>';
    });
    cartItemsEl.innerHTML = html;
    cartTotalEl.textContent = totalCart.toLocaleString();
}
window.toggleCart = () => { cartSidebar.classList.toggle('active'); if (cartSidebar.classList.contains('active')) renderCartItems(); };

async function sendOrderEmail(orderData) {
    if (!emailJsReady) return false;
    try {
        const sanitizedData = {
            customer_name: sanitizeText(orderData.name).substring(0,100),
            customer_phone: sanitizeText(orderData.phone).substring(0,20),
            customer_email: sanitizeText(orderData.email).substring(0,150),
            customer_address: sanitizeText(orderData.address).substring(0,300),
            order_items: sanitizeText(orderData.details).substring(0,2000),
            total_price: 'Rs. ' + orderData.total.toLocaleString(),
            order_date: new Date().toLocaleString('en-LK')
        };
        await emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, sanitizedData);
        return true;
    } catch(e) { return false; }
}

let lastOrderTime = 0;
const ORDER_COOLDOWN_MS = 10000;
window.placeOrder = async () => {
    const now = Date.now();
    if (now - lastOrderTime < ORDER_COOLDOWN_MS) {
        const remaining = Math.ceil((ORDER_COOLDOWN_MS - (now - lastOrderTime)) / 1000);
        showToast('⏳ Please wait ' + remaining + ' seconds before placing another order.');
        return;
    }
    if (cart.length === 0) { showToast('Cart is empty'); return; }
    const name = document.getElementById('customerName').value.trim();
    const email = document.getElementById('customerEmail').value.trim();
    const address = document.getElementById('customerAddress').value.trim();
    const phone = document.getElementById('customerPhone').value.trim();
    if (!isNotBlank(name)) { showToast('❌ Please enter your full name.'); return; }
    if (!isNotBlank(email) || !isValidEmail(email)) { showToast('❌ Please enter a valid email address.'); return; }
    if (!isNotBlank(address)) { showToast('❌ Please enter your delivery address.'); return; }
    if (name.length > 100) { showToast('❌ Name is too long (max 100 characters).'); return; }
    if (address.length > 300) { showToast('❌ Address is too long (max 300 characters).'); return; }
    let orderTotal = 0, orderDetails = '';
    for (const item of cart) {
        const prod = products.find(p => p.id === item.productId);
        if (prod) {
            let subtotal = (prod.price || 0) * item.quantity;
            orderTotal += subtotal;
            orderDetails += '• ' + prod.name + (item.colour ? ' (' + item.colour.name + ')' : '') + ' × ' + item.quantity + ' = Rs. ' + subtotal.toLocaleString() + '\n';
        }
    }
    lastOrderTime = now;
    const success = await sendOrderEmail({ name, phone, email, address, details: orderDetails, total: orderTotal });
    if (success) {
        cart = []; saveCartAndUpdate();
        ['customerName','customerPhone','customerEmail','customerAddress'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
        toggleCart();
        showToast('✅ Order sent! Check your email.');
    } else { showToast('❌ Email failed. Please try again or contact support.'); lastOrderTime = 0; }
};

let lastChatTime = 0;
const CHAT_COOLDOWN_MS = 800;
async function getBotReply(userMessage) {
    const lowerMsg = userMessage.toLowerCase();
    const greetings = ['hi','hello','hey','greetings','good morning','good afternoon','good evening'];
    if (greetings.some(g => lowerMsg.startsWith(g))) return "Hello beauty! 👋 I'm LARA's AI assistant. Ask me about products, prices, shades, new arrivals, or anything beauty! 💄";
    if (lowerMsg.includes('help') || lowerMsg.includes('what can you do')) return "You can ask me:\n• 'Show lipsticks'\n• 'Products under Rs.3000'\n• 'Price of [product]'\n• 'Shades of [product]'\n• 'New arrivals'\n• Or anything about beauty products! ✨";
    try {
        const trainingSnap = await db.collection('chatbotTraining').get();
        let bestMatch = null, highestScore = 0;
        trainingSnap.forEach(doc => {
            const data = doc.data();
            let score = 0;
            const keywords = Array.isArray(data.keywords) ? data.keywords : [];
            keywords.forEach(keyword => { if (lowerMsg.includes(sanitizeText(keyword).toLowerCase())) score += 3; });
            const questionWords = sanitizeText(data.question || '').toLowerCase().replace(/[?.,!]/g,'').split(' ').filter(w => w.length > 2);
            questionWords.forEach(word => { if (lowerMsg.includes(word)) score += 1; });
            if (lowerMsg.includes(sanitizeText(data.question || '').toLowerCase())) score += 5;
            if (sanitizeText(data.priority || '') === 'high') score += 2;
            if (score > highestScore && score >= 3) { highestScore = score; bestMatch = { ...data, id: doc.id }; }
        });
        if (bestMatch && highestScore >= 3) {
            try { db.collection('chatbotTraining').doc(bestMatch.id).update({ usageCount: firebase.firestore.FieldValue.increment(1) }).catch(()=>{}); } catch(e) {}
            return sanitizeText(bestMatch.answer || '');
        }
    } catch(e) {}
    let filtered = [...products];
    if (lowerMsg.includes('lipstick')||lowerMsg.includes('lip')) filtered = filtered.filter(p => p.category && p.category.toLowerCase().includes('lipstick'));
    else if (lowerMsg.includes('skincare')||lowerMsg.includes('skin')||lowerMsg.includes('cream')) filtered = filtered.filter(p => p.category && p.category.toLowerCase().includes('skincare'));
    else if (lowerMsg.includes('perfume')||lowerMsg.includes('fragrance')) filtered = filtered.filter(p => p.category && p.category.toLowerCase().includes('perfume'));
    else if (lowerMsg.includes('makeup')||lowerMsg.includes('make up')) filtered = filtered.filter(p => p.category && p.category.toLowerCase().includes('makeup'));
    const underMatch = lowerMsg.match(/(?:under|below|less than|cheaper than)\s*rs\.?\s*(\d+)/i);
    if (underMatch) { const max = parseInt(underMatch[1]); if (!isNaN(max) && max >= 0) filtered = filtered.filter(p => (p.price || 0) <= max); }
    const overMatch = lowerMsg.match(/(?:over|above|more than)\s*rs\.?\s*(\d+)/i);
    if (overMatch) { const min = parseInt(overMatch[1]); if (!isNaN(min) && min >= 0) filtered = filtered.filter(p => (p.price || 0) >= min); }
    let exactProduct = null;
    for (const p of products) { if (lowerMsg.includes(p.name.toLowerCase())) { exactProduct = p; break; } }
    if (exactProduct && (lowerMsg.includes('price')||lowerMsg.includes('cost')||lowerMsg.includes('how much'))) return '💰 **' + exactProduct.name + '** costs Rs. ' + (exactProduct.price || 0).toLocaleString() + '. ' + (exactProduct.description || 'Premium quality product.');
    if (exactProduct && (lowerMsg.includes('shade')||lowerMsg.includes('colour')||lowerMsg.includes('color'))) { const shades = (exactProduct.colours || []).map(c => c.name).join(', '); return shades ? '🎨 **' + exactProduct.name + '** available shades: ' + shades + '.' : '**' + exactProduct.name + '** has no shade options.'; }
    if (exactProduct) { let shadesText = (exactProduct.colours && exactProduct.colours.length) ? ' Available shades: ' + exactProduct.colours.map(c => c.name).join(', ') + '.' : ''; return '✨ **' + exactProduct.name + '**\n💰 Rs. ' + (exactProduct.price || 0).toLocaleString() + '\n📝 ' + (exactProduct.description || 'Premium quality.') + shadesText + '\n\nAdd to cart from the shop! 🛒'; }
    if (lowerMsg.includes('new arrival')||lowerMsg.includes('latest')||lowerMsg.includes('new product')) { const sorted = [...products].sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0)).slice(0,5); return sorted.length ? '🆕 **Latest Products:**\n' + sorted.map(p => '• ' + p.name + ' - Rs. ' + (p.price||0).toLocaleString()).join('\n') : "No new arrivals yet."; }
    if (filtered.length > 0 && filtered.length < products.length) { const list = filtered.slice(0,5).map(p => '• **' + p.name + '** - Rs. ' + (p.price||0).toLocaleString()).join('\n'); return '🌸 I found ' + filtered.length + ' product(s):\n' + list + (filtered.length>5?'\n...and more!':'') + '\n\nBrowse our shop for details! 💝'; }
    if (lowerMsg.includes('all product')||lowerMsg.includes('show all')||lowerMsg.includes('what do you have')) { const list = products.slice(0,8).map(p => '• ' + p.name + ' (' + (p.category||'Beauty') + ')').join('\n'); return products.length ? '🌟 **Our Collection:**\n' + list + (products.length>8?'\n...and '+(products.length-8)+' more!':'') + '\n\nAsk about any product for details! ✨' : "No products available at the moment."; }
    try {
        const sanitizedQuestion = sanitizeText(userMessage).substring(0,500);
        if (sanitizedQuestion.length > 0) await db.collection('unansweredQuestions').add({ question: sanitizedQuestion, timestamp: firebase.firestore.FieldValue.serverTimestamp() });
    } catch(e) {}
    return "I'm still learning about that! 🤔\n\nTry asking:\n• 'Show lipsticks under Rs.5000'\n• 'What perfumes do you have?'\n• 'Price of [product name]'\n• 'New arrivals'\n\nI'll save your question and learn from it! 📚";
}

const chatMessagesDiv = document.getElementById('chatMessages');
const chatInput = document.getElementById('chatInput');
const chatToggleBtn = document.getElementById('chatToggleBtn');
const chatWindow = document.getElementById('chatWindow');
const closeChatBtn = document.getElementById('closeChatBtn');
const chatWidgetCloseBtn = document.getElementById('chatWidgetCloseBtn');

function addMessage(text, isUser) {
    const div = document.createElement('div');
    div.className = 'message ' + (isUser ? 'user-msg' : 'bot-msg');
    const formatted = isUser ? escapeHtml(text) : formatBotReply(text);
    div.innerHTML = '<div class="bubble">' + formatted + '</div>';
    chatMessagesDiv.appendChild(div);
    chatMessagesDiv.scrollTop = chatMessagesDiv.scrollHeight;
}
async function sendChatMessage() {
    const rawText = chatInput.value;
    const text = rawText.replace(/<[^>]*>/g, '').trim();
    if (!text) return;
    const now = Date.now();
    if (now - lastChatTime < CHAT_COOLDOWN_MS) { showToast('⏳ Please wait a moment before sending another message.'); return; }
    lastChatTime = now;
    if (text.length > 500) { showToast('⚠️ Message is too long (max 500 characters).'); return; }
    addMessage(text, true);
    chatInput.value = '';
    chatInput.disabled = true;
    const typingDiv = document.createElement('div');
    typingDiv.className = 'message bot-msg';
    typingDiv.innerHTML = '<div class="bubble"><i class="fas fa-circle-notch fa-spin"></i> Thinking...</div>';
    typingDiv.id = 'typingIndicator';
    chatMessagesDiv.appendChild(typingDiv);
    let reply;
    try { reply = await getBotReply(text); } catch(e) { reply = "I'm having trouble processing that right now. Please try again! 🙏"; }
    document.getElementById('typingIndicator')?.remove();
    addMessage(reply, false);
    chatInput.disabled = false;
    chatInput.focus();
}
chatToggleBtn.addEventListener('click', () => { chatWindow.classList.toggle('open'); });
closeChatBtn.addEventListener('click', () => { chatWindow.classList.remove('open'); });
chatWidgetCloseBtn.addEventListener('click', (e) => { e.stopPropagation(); chatWidget.style.display = 'none'; });
document.getElementById('sendChatBtn').addEventListener('click', sendChatMessage);
chatInput.addEventListener('keypress', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); } });
chatInput.addEventListener('paste', (e) => { e.preventDefault(); const pastedText = (e.clipboardData || window.clipboardData).getData('text'); const cleanText = pastedText.replace(/<[^>]*>/g, ''); chatInput.value = cleanText.substring(0,500); });

loadTrainingData();
setupRealtimeProducts();
renderCartItems();
updateCartCount();
setInterval(loadTrainingData, 300000);