// Reusable quiz. Usage: Quiz.mount(el, {options:[...], questions:[{q, answer, why}]})
// Each question uses the same option set in the same order, so neither position nor length gives the answer away.
window.Quiz={mount(root,cfg){let score=0,done=0;const total=cfg.questions.length;
const s=document.createElement('p');s.className='score';
cfg.questions.forEach((item,i)=>{const box=document.createElement('div');box.className='quiz-q';
box.innerHTML=`<p>${i+1}. ${item.q}</p><div class="quiz-opts"></div><div class="quiz-fb"></div>`;
const opts=box.querySelector('.quiz-opts'),fb=box.querySelector('.quiz-fb');let answered=false;
cfg.options.forEach(o=>{const b=document.createElement('button');b.textContent=o;b.onclick=()=>{if(answered)return;answered=true;done++;
const ok=o===item.answer;if(ok)score++;b.classList.add(ok?'right':'wrong');
if(!ok)[...opts.children].find(x=>x.textContent===item.answer).classList.add('right');
fb.textContent=(ok?'Right. ':'Not quite. ')+item.why;if(done===total)s.textContent=`Score: ${score}/${total}`;};opts.appendChild(b);});
root.appendChild(box);});root.appendChild(s);}};
