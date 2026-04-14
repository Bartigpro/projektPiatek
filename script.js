const videoElement = document.getElementById('video');
const canvasElement = document.getElementById('canvas');
const canvasCtx = canvasElement.getContext('2d', { alpha: false });

const scoreElement = document.getElementById('score');
const timerElement = document.getElementById('timer');
const highScoreElement = document.getElementById('high-score');
const hudElement = document.getElementById('hud');
const overlayMessage = document.getElementById('overlay-message');
const overlayEnd = document.getElementById('overlay-end');
const instructionText = document.getElementById('instruction-text');

let gameState = 'MENU'; 
let activeMode = 'CIRCLES'; 
let score = 0;
let highScore = 0;

let gameTimer = 30;
let gameInterval;
let frameCount = 0;
let canRestart = true;
let rgbHue = 0;
let flashOpacity = 0;

let countdownValue = 0;
let isCountingDown = false;

let currentLightStatus = null;
let lastLightRequestTime = 0;

let hoveredMode = null;
let modeSwitchProgress = 0; 
const SWITCH_DURATION = 25; 

let rawHands = []; 
let lerpHands = []; 
const LERP_FACTOR = 0.35; 

const GAME_BOX = { w: 0.7, h: 0.8, x: 0.15, y: 0.1 }; 
let circleTarget = { x: 0.5, y: 0.5, radius: 0.04 };
let playerShip = { x: 0.5, y: 0.85 }; 
let obstacles = [];
let lasers = []; 
let paintLines = [];
let shieldEnemies = [];
let pongBall = { x: 0.5, y: 0.3, vx: 0.009, vy: 0.009 };

function lerp(start, end, amt) { return (1 - amt) * start + amt * end; }

const AudioContext = window.AudioContext || window.webkitAudioContext;
const audioCtx = new AudioContext();

function playSound(type, freq, dropoff, duration) {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type; 
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    if(dropoff) osc.frequency.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + duration);
    gain.gain.setValueAtTime(0.05, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + duration);
}

const sfx = {
    score: () => playSound('sine', 1200, false, 0.1),
    pongHit: () => playSound('square', 600, false, 0.1),
    pongWall: () => playSound('square', 300, false, 0.1),
    laser: () => playSound('sawtooth', 800, true, 0.2),
    explosion: () => playSound('square', 150, true, 0.3),
    gameOver: () => playSound('sawtooth', 200, true, 0.8),
    confirm: () => playSound('triangle', 800, false, 0.2),
    tick: () => playSound('sine', 400, false, 0.05)
};

const MAX_PARTICLES = 60; 
const particlePool = Array.from({length: MAX_PARTICLES}, () => ({x:0, y:0, vx:0, vy:0, life:0, color:'white'}));

function emitParticles(x, y, color) {
    let spawned = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
        if (particlePool[i].life <= 0) {
            let p = particlePool[i];
            p.x = x; p.y = y;
            p.vx = (Math.random() - 0.5) * 0.02;
            p.vy = (Math.random() - 0.5) * 0.02;
            p.life = 1.0; p.color = color;
            spawned++;
            if (spawned >= 8) break;
        }
    }
}

function saveScore(mode, newScore) {
    let scores = JSON.parse(localStorage.getItem(`scores_${mode}`)) || [];
    scores.push({ score: newScore, date: new Date().toLocaleDateString() });
    scores.sort((a, b) => b.score - a.score);
    scores = scores.slice(0, 5);
    localStorage.setItem(`scores_${mode}`, JSON.stringify(scores));
    return scores;
}

const tabs = document.querySelectorAll('.tab');
tabs.forEach(tab => {
    tab.addEventListener('click', () => {
        isCountingDown = false;
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        activeMode = tab.id.replace('tab-', '').toUpperCase();
        
        highScore = localStorage.getItem(`highScore_${activeMode}`) || 0;
        highScoreElement.innerText = highScore;

        if (['PAINT', 'LIGHT'].includes(activeMode)) {
            gameState = 'PLAYING';
            hudElement.style.display = 'none';
            overlayMessage.classList.remove('active');
            overlayEnd.classList.remove('active');
        } else {
            gameState = 'MENU';
            hudElement.style.display = 'flex';
            overlayMessage.classList.add('active');
            overlayEnd.classList.remove('active');
            instructionText.innerText = `Tryb: ${tab.innerText}. Pokaż 👌 aby zacząć.`;
        }
    });
});

highScore = localStorage.getItem(`highScore_${activeMode}`) || 0;
highScoreElement.innerText = highScore;

function resizeCanvas() {
    canvasElement.width = window.innerWidth;
    canvasElement.height = window.innerHeight;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function getViewport() {
    if (['PAINT', 'LIGHT'].includes(activeMode) || (gameState !== 'PLAYING' && !isCountingDown)) return { x: 0, y: 0, w: 1, h: 1 };
    return GAME_BOX;
}

async function callLightApi(state) {
    const now = Date.now();
    if (state === currentLightStatus || now - lastLightRequestTime < 3000) return;
    currentLightStatus = state;
    lastLightRequestTime = now;
    console.log(`API Call: Light ${state}`);
}

function updateGameLogic() {
    frameCount++;
    if (rawHands.length > 0) {
        if (lerpHands.length !== rawHands.length) {
            lerpHands = rawHands.map(h => ({...h}));
        } else {
            for (let i = 0; i < rawHands.length; i++) {
                lerpHands[i].x = lerp(lerpHands[i].x, rawHands[i].x, LERP_FACTOR);
                lerpHands[i].y = lerp(lerpHands[i].y, rawHands[i].y, LERP_FACTOR);
                lerpHands[i].isThumbsUp = rawHands[i].isThumbsUp;
                lerpHands[i].isThumbsDown = rawHands[i].isThumbsDown;
                lerpHands[i].isPalm = rawHands[i].isPalm;
                lerpHands[i].isPinch = rawHands[i].isPinch;
                lerpHands[i].isFist = rawHands[i].isFist;
            }
        }
    } else { lerpHands = []; }

    let currentHovered = null;
    let isThumbsUpPresent = rawHands.some(h => h.isThumbsUp);
    let canChangeMode = gameState === 'MENU' || gameState === 'FINISHED' || ['PAINT', 'LIGHT'].includes(activeMode);

    rawHands.forEach(pointerHand => {
        const hX = pointerHand.x * canvasElement.width;
        const hY = pointerHand.y * canvasElement.height;
        
        if (canChangeMode) {
            tabs.forEach(tab => {
                const rect = tab.getBoundingClientRect();
                if (hX >= rect.left && hX <= rect.right && hY >= rect.top && hY <= rect.bottom) {
                    const tabMode = tab.id.replace('tab-', '').toUpperCase();
                    if (tabMode !== activeMode) {
                        currentHovered = tab;
                    }
                }
            });
        }

        if ((gameState === 'MENU' || gameState === 'FINISHED') && pointerHand.isPinch && !['PAINT', 'LIGHT'].includes(activeMode) && canRestart && !isCountingDown) {
            startCountdown();
        }
    });

    tabs.forEach(tab => {
        tab.classList.remove('hover');
        if (!tab.classList.contains('active')) {
            tab.style.background = ""; 
        }
    });

    if (currentHovered && canChangeMode) {
        hoveredMode = currentHovered;
        hoveredMode.classList.add('hover');
        
        if (isThumbsUpPresent) {
            modeSwitchProgress++;
            const pct = (modeSwitchProgress / SWITCH_DURATION) * 100;
            hoveredMode.style.background = `linear-gradient(90deg, #a020f0 ${pct}%, #333 ${pct}%)`;
            
            if (modeSwitchProgress >= SWITCH_DURATION) {
                hoveredMode.click();
                modeSwitchProgress = 0;
                sfx.confirm();
            }
        } else {
            modeSwitchProgress = Math.max(0, modeSwitchProgress - 1);
            if(modeSwitchProgress === 0) hoveredMode.style.background = "";
        }
    } else {
        hoveredMode = null;
        modeSwitchProgress = 0;
    }

    if (gameState === 'PLAYING') {
        if (activeMode === 'CIRCLES') updateCircles(lerpHands);
        if (activeMode === 'SPACE') updateSpaceLogic(lerpHands);
        if (activeMode === 'PONG') updatePongLogic(lerpHands);
        if (activeMode === 'PAINT') updatePaint(rawHands);
        if (activeMode === 'SHIELD') updateShield(lerpHands);
        if (activeMode === 'LIGHT') {
            rawHands.forEach(h => {
                if (h.isThumbsUp) callLightApi('ON');
                if (h.isThumbsDown) callLightApi('OFF');
            });
        }
    }

    particlePool.forEach(p => { if (p.life > 0) { p.x += p.vx; p.y += p.vy; p.life -= 0.04; } });
}

function updateCircles(hands) {
    hands.forEach(pos => {
        const dx = pos.x - circleTarget.x;
        const dy = pos.y - circleTarget.y;
        if (Math.sqrt(dx*dx + dy*dy) < circleTarget.radius + 0.02) { 
            score++; scoreElement.innerText = score; sfx.score();
            emitParticles(circleTarget.x, circleTarget.y, 'cyan');
            circleTarget.x = GAME_BOX.x + 0.1 + Math.random() * (GAME_BOX.w - 0.2);
            circleTarget.y = GAME_BOX.y + 0.1 + Math.random() * (GAME_BOX.h - 0.2);
        }
    });
}

function updateSpaceLogic(hands) {
    if (hands.length === 0) return;
    playerShip.x = Math.max(GAME_BOX.x + 0.06, Math.min(GAME_BOX.x + GAME_BOX.w - 0.06, hands[0].x));
    if (hands.some(h => h.isPinch) && frameCount % 8 === 0) { lasers.push({x: playerShip.x, y: 0.83}); sfx.laser(); }
    lasers.forEach((l, i) => { l.y -= 0.03; if (l.y < GAME_BOX.y) lasers.splice(i, 1); });
    if (frameCount % 25 === 0) { obstacles.push({ x: GAME_BOX.x + 0.05 + Math.random() * (GAME_BOX.w - 0.1), y: GAME_BOX.y - 0.05, s: 0.06 }); }
    obstacles.forEach((o, i) => {
        o.y += 0.015; 
        lasers.forEach((l, li) => {
            if (Math.abs(l.x - o.x) < o.s && Math.abs(l.y - o.y) < o.s) {
                emitParticles(o.x, o.y, 'yellow'); sfx.explosion();
                score += 5; scoreElement.innerText = score; obstacles.splice(i, 1); lasers.splice(li, 1);
            }
        });
        if (o && Math.abs(o.x - playerShip.x) < 0.06 && Math.abs(o.y - 0.85) < 0.05) {
            score = Math.max(0, score - 5); scoreElement.innerText = score; obstacles.splice(i, i);
        } else if (o && o.y > GAME_BOX.y + GAME_BOX.h) { obstacles.splice(i, 1); }
    });
}

function updatePongLogic(hands) {
    if (hands.length === 0) return;
    playerShip.x = Math.max(GAME_BOX.x + 0.06, Math.min(GAME_BOX.x + GAME_BOX.w - 0.06, hands[0].x));
    pongBall.x += pongBall.vx; pongBall.y += pongBall.vy;
    if (pongBall.x <= GAME_BOX.x || pongBall.x >= GAME_BOX.x + GAME_BOX.w) { pongBall.vx *= -1; sfx.pongWall(); flashOpacity = 0.2; }
    if (pongBall.y <= GAME_BOX.y) { pongBall.vy *= -1; sfx.pongWall(); flashOpacity = 0.2; }
    const paddleY = GAME_BOX.y + GAME_BOX.h - 0.05;
    if (pongBall.y >= paddleY - 0.02 && Math.abs(pongBall.x - playerShip.x) < 0.08) {
        score += 5; scoreElement.innerText = score; sfx.pongHit();
        pongBall.vy *= -1.05; pongBall.y = paddleY - 0.03;
        pongBall.vx += (pongBall.x - playerShip.x) * 0.1;
    }
    if (pongBall.y > GAME_BOX.y + GAME_BOX.h) stopGame();
}

function updateShield(hands) {
    if (frameCount % 20 === 0) {
        const angle = Math.random() * 6.28;
        shieldEnemies.push({ x: 0.5, y: 0.5, vx: Math.cos(angle) * 0.01, vy: Math.sin(angle) * 0.01, invincible: 12 });
    }
    for (let i = shieldEnemies.length - 1; i >= 0; i--) {
        let e = shieldEnemies[i];
        if (e.invincible > 0) e.invincible--;
        e.x += e.vx; e.y += e.vy;
        let hit = false;
        if (e.invincible <= 0) { hands.forEach(pos => { if (Math.sqrt((pos.x-e.x)**2 + (pos.y-e.y)**2) < 0.1) hit = true; }); }
        if (hit) {
            emitParticles(e.x, e.y, 'red'); sfx.score();
            shieldEnemies.splice(i, 1); score += 10; scoreElement.innerText = score;
        } else if (e.x < 0 || e.x > 1 || e.y < 0 || e.y > 1) { shieldEnemies.splice(i, 1); }
    }
}

function updatePaint(hands) {
    hands.forEach((pos, index) => { if (!pos.isFist) paintLines.push({ x: pos.x, y: pos.y, life: 300, id: index }); });
    paintLines = paintLines.filter(p => p.life-- > 0);
}

function gameLoop() {
    updateGameLogic();
    canvasCtx.fillStyle = "black"; 
    canvasCtx.fillRect(0, 0, canvasElement.width, canvasElement.height);
    const viewport = getViewport();
    const bx = viewport.x * canvasElement.width, by = viewport.y * canvasElement.height;
    const bw = viewport.w * canvasElement.width, bh = viewport.h * canvasElement.height;

    if (videoElement.readyState >= 2) {
        const vw = videoElement.videoWidth, vh = videoElement.videoHeight;
        const vRatio = vw / vh, bRatio = bw / bh;
        let sW = vw, sH = vh, sx = 0, sy = 0;
        if (vRatio > bRatio) { sW = vh * bRatio; sx = (vw - sW) / 2; } else { sH = vw / bRatio; sy = (vh - sH) / 2; }

        canvasCtx.save();
        if (viewport.w < 1) {
            rgbHue = (rgbHue + 1) % 360;
            canvasCtx.strokeStyle = `hsl(${rgbHue}, 100%, 50%)`;
            canvasCtx.lineWidth = 4;
            canvasCtx.strokeRect(bx - 2, by - 2, bw + 4, bh + 4);
        }
        canvasCtx.beginPath(); canvasCtx.rect(bx, by, bw, bh); canvasCtx.clip();
        if (gameState !== 'PLAYING' && !isCountingDown) canvasCtx.globalAlpha = 0.4;
        canvasCtx.translate(bx + bw, by); canvasCtx.scale(-1, 1);
        canvasCtx.drawImage(videoElement, sx, sy, sW, sH, 0, 0, bw, bh);
        canvasCtx.restore();

        if (flashOpacity > 0) {
            canvasCtx.fillStyle = `rgba(255, 255, 255, ${flashOpacity})`;
            canvasCtx.fillRect(bx, by, bw, bh);
            flashOpacity -= 0.04;
        }
    }

    if (isCountingDown) {
        canvasCtx.fillStyle = "white";
        canvasCtx.font = "bold 120px Orbitron";
        canvasCtx.textAlign = "center";
        canvasCtx.textBaseline = "middle";
        canvasCtx.fillText(countdownValue, canvasElement.width / 2, canvasElement.height / 2);
    }

    if (gameState === 'PLAYING') {
        particlePool.forEach(p => {
            if (p.life > 0) {
                canvasCtx.globalAlpha = p.life; canvasCtx.fillStyle = p.color;
                canvasCtx.fillRect(p.x * canvasElement.width, p.y * canvasElement.height, 4, 4);
            }
        });
        canvasCtx.globalAlpha = 1.0;
        if (activeMode === 'CIRCLES') drawCircles();
        if (activeMode === 'SPACE') drawSpace();
        if (activeMode === 'PAINT') drawPaint();
        if (activeMode === 'SHIELD') drawShield();
        if (activeMode === 'PONG') drawPong();
        if (activeMode === 'LIGHT') drawLightUI();
    }

    rawHands.forEach(hand => {
        const hX = hand.x * canvasElement.width, hY = hand.y * canvasElement.height;
        canvasCtx.font = "32px Arial";
        if (hand.isThumbsUp) canvasCtx.fillText("👍", hX - 16, hY - 16);
        else if (hand.isThumbsDown) canvasCtx.fillText("👎", hX - 16, hY - 16);
        else if (hand.isPinch) canvasCtx.fillText("👌", hX - 16, hY - 16);
        else {
            canvasCtx.beginPath(); canvasCtx.arc(hX, hY, 8, 0, 6.28);
            canvasCtx.fillStyle = 'white';
            canvasCtx.fill();
        }
    });
    requestAnimationFrame(gameLoop);
}

function drawCircles() {
    canvasCtx.beginPath();
    canvasCtx.arc(circleTarget.x * canvasElement.width, circleTarget.y * canvasElement.height, circleTarget.radius * canvasElement.width, 0, 6.28);
    canvasCtx.fillStyle = 'cyan'; canvasCtx.fill();
}

function drawSpace() {
    canvasCtx.fillStyle = '#ff00de';
    canvasCtx.fillRect((playerShip.x - 0.06)*canvasElement.width, 0.85*canvasElement.height, 0.12*canvasElement.width, 15);
    lasers.forEach(l => { canvasCtx.fillStyle = 'yellow'; canvasCtx.fillRect(l.x * canvasElement.width - 2, l.y * canvasElement.height, 4, 12); });
    obstacles.forEach(o => { canvasCtx.fillStyle = 'red'; canvasCtx.fillRect((o.x - o.s/2)*canvasElement.width, o.y*canvasElement.height, o.s*canvasElement.width, o.s*canvasElement.width); });
}

function drawPong() {
    canvasCtx.fillStyle = 'white';
    const pY = (GAME_BOX.y + GAME_BOX.h - 0.05) * canvasElement.height;
    canvasCtx.fillRect((playerShip.x - 0.06)*canvasElement.width, pY, 0.12*canvasElement.width, 15);
    canvasCtx.beginPath(); canvasCtx.arc(pongBall.x * canvasElement.width, pongBall.y * canvasElement.height, 10, 0, 6.28); canvasCtx.fill();
}

function drawShield() {
    shieldEnemies.forEach(e => {
        canvasCtx.beginPath(); canvasCtx.arc(e.x * canvasElement.width, e.y * canvasElement.height, 12, 0, 6.28);
        canvasCtx.fillStyle = e.invincible > 0 ? 'rgba(255,0,0,0.3)' : 'red'; canvasCtx.fill();
    });
}

function drawPaint() {
    canvasCtx.lineWidth = 10; canvasCtx.lineCap = 'round'; canvasCtx.strokeStyle = 'cyan';
    [0, 1].forEach(id => {
        const lines = paintLines.filter(p => p.id === id);
        lines.forEach((p, i) => {
            if (i > 0) {
                canvasCtx.beginPath(); canvasCtx.globalAlpha = Math.min(1, p.life / 60);
                canvasCtx.moveTo(lines[i-1].x * canvasElement.width, lines[i-1].y * canvasElement.height);
                canvasCtx.lineTo(p.x * canvasElement.width, p.y * canvasElement.height); canvasCtx.stroke();
            }
        });
    });
    canvasCtx.globalAlpha = 1;
}

function drawLightUI() {
    canvasCtx.fillStyle = 'white'; canvasCtx.font = "24px Orbitron"; canvasCtx.textAlign = "center";
    canvasCtx.fillText("TRYB ŚWIATŁO", canvasElement.width/2, 120);
    canvasCtx.font = "18px Orbitron"; canvasCtx.fillText("👍 Włącz | 👎 Wyłącz", canvasElement.width/2, 160);
}

function startCountdown() {
    if (isCountingDown) return;
    isCountingDown = true;
    countdownValue = 3;
    overlayMessage.classList.remove('active');
    overlayEnd.classList.remove('active');
    
    sfx.tick();
    const interval = setInterval(() => {
        countdownValue--;
        if (countdownValue > 0) {
            sfx.tick();
        } else {
            clearInterval(interval);
            isCountingDown = false;
            startGame();
        }
    }, 1000);
}

function startGame() {
    if(!canRestart) return;
    gameState = 'PLAYING'; score = 0; scoreElement.innerText = "0"; gameTimer = 30;
    obstacles = []; paintLines = []; shieldEnemies = []; lasers = [];
    
    pongBall = { 
        x: GAME_BOX.x + GAME_BOX.w / 2, 
        y: GAME_BOX.y + 0.1, 
        vx: 0.009, 
        vy: 0.009 
    };

    overlayMessage.classList.remove('active'); overlayEnd.classList.remove('active');
    if (!['PONG', 'LIGHT', 'PAINT'].includes(activeMode)) {
        gameInterval = setInterval(() => {
            gameTimer--; timerElement.innerText = gameTimer + "s";
            if (gameTimer <= 0) stopGame();
        }, 1000);
    }
}

function stopGame() {
    clearInterval(gameInterval); gameState = 'FINISHED'; sfx.gameOver();
    const modeScores = saveScore(activeMode, score);
    const currentRank = modeScores.findIndex(s => s.score === score) + 1;
    if (score > highScore) { highScore = score; localStorage.setItem(`highScore_${activeMode}`, highScore); highScoreElement.innerText = highScore; }
    
    let tableHtml = `<table class="score-table">`;
    modeScores.forEach((s, index) => {
        const isCurrent = (index + 1 === currentRank && s.score === score);
        tableHtml += `<tr class="${isCurrent ? 'current-run' : ''}"><td>#${index + 1}</td><td>${s.score} pkt</td><td>${s.date}</td></tr>`;
    });
    tableHtml += `</table>`;

    overlayEnd.innerHTML = `<h1>Koniec Gry!</h1><p>Tryb: ${activeMode}</p><h2>Wynik: ${score}</h2>${currentRank > 0 ? `<p>Miejsce: #<b>${currentRank}</b></p>` : ''}${tableHtml}<p style="margin-top:20px;">Pokaż 👌 aby spróbować ponownie</p>`;
    overlayEnd.classList.add('active');
    canRestart = false; setTimeout(() => { canRestart = true; }, 3000);
}

function onResults(results) {
    const temp = [];
    if (results.multiHandLandmarks && videoElement.readyState >= 2) {
        const vp = getViewport();
        const vw = videoElement.videoWidth, vh = videoElement.videoHeight;
        const bw = vp.w * canvasElement.width, bh = vp.h * canvasElement.height;
        const vR = vw / vh, bR = bw / bh;
        let rW = vw, rH = vh, oX = 0, oY = 0;
        if (vR > bR) { rW = vh * bR; oX = (vw - rW) / 2; } else { rH = vw / bR; oY = (vh - rH) / 2; }

        for (const landmarks of results.multiHandLandmarks) {
            let pX = ((1 - landmarks[8].x) * vw - oX) / rW;
            let pY = (landmarks[8].y * vh - oY) / rH;

            if (gameState === 'PLAYING' && !['PAINT', 'LIGHT'].includes(activeMode)) {
                pX = Math.max(0, Math.min(1, pX));
                pY = Math.max(0, Math.min(1, pY));
            }

            temp.push({
                x: vp.x + pX * vp.w, y: vp.y + pY * vp.h,
                isThumbsUp: landmarks[4].y < landmarks[3].y && landmarks[4].y < landmarks[5].y && landmarks[4].y < landmarks[17].y,
                isThumbsDown: landmarks[4].y > landmarks[3].y && landmarks[4].y > landmarks[5].y && landmarks[4].y > landmarks[17].y,
                isPalm: landmarks[8].y < landmarks[5].y && landmarks[12].y < landmarks[9].y,
                isFist: landmarks[8].y > landmarks[5].y && landmarks[12].y > landmarks[9].y,
                isPinch: Math.hypot(landmarks[4].x - landmarks[8].x, landmarks[4].y - landmarks[8].y) < 0.05
            });
        }
    }
    rawHands = temp;
}

const hands = new Hands({locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`});
hands.setOptions({ maxNumHands: 2, modelComplexity: 0, minDetectionConfidence: 0.6, minTrackingConfidence: 0.6 });
hands.onResults(onResults);
new Camera(videoElement, { onFrame: async () => { await hands.send({image: videoElement}); }, width: 640, height: 480 }).start();
requestAnimationFrame(gameLoop);