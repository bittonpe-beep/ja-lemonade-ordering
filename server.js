const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const PORT = process.env.PORT || 10000;
const STAFF_PASSWORD = process.env.STAFF_PASSWORD;
const CUSTOMER_ORIGIN = "https://ja-lemonade-orders.onrender.com";
let orders = [];
let reviews = [];
const reviewAttempts = new Map();
const menu = {
  lemonade: ["Lemonade", 1], "sweet-tea": ["Iced sweet tea", 1.5],
  "unsweet-tea": ["Iced unsweet tea", .5], "arnold-unsweet": ["Arnold Palmer (unsweet tea)", 1.5],
  "arnold-sweet": ["Arnold Palmer (sweet tea)", 1.5], water: ["Water", 1], "sparkling-water": ["Sparkling Water", 2],
  sprite: ["Sprite", 3], coke: ["Coke", 3], "coke-zero": ["Coke Zero", 3], "dr-pepper": ["Dr Pepper", 3],
  brownies: ["Brownies", 1], cookies: ["Cookies (2 pcs)", 1],
  lays: ["Lay’s", 2], cheetos: ["Cheetos", 2], doritos: ["Doritos", 2], fritos: ["Fritos", 2], ruffles: ["Ruffles", 2], funyuns: ["Funyuns", 2], popcorn: ["Popcorn", 2]
};
function send(res, status, data, headers={}) {
  res.writeHead(status, {"Content-Type":"application/json; charset=utf-8", ...headers});
  res.end(JSON.stringify(data));
}
function authorized(req) {
  const supplied = req.headers["x-staff-password"] || "";
  return STAFF_PASSWORD && supplied.length === STAFF_PASSWORD.length &&
    crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(STAFF_PASSWORD));
}
function readBody(req) {
  return new Promise((resolve,reject)=>{let raw="";req.on("data",c=>{raw+=c;if(raw.length>20000) reject(new Error("Request too large"));});req.on("end",()=>{try{resolve(JSON.parse(raw||"{}"));}catch(e){reject(e);}});req.on("error",reject);});
}
const server = http.createServer(async (req,res)=>{
  const origin = req.headers.origin;
  const allowed = origin === CUSTOMER_ORIGIN || !origin;
  if (allowed && origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary","Origin");
  res.setHeader("Access-Control-Allow-Methods","GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Content-Type,X-Staff-Password");
  if(req.method==="OPTIONS"){res.writeHead(204);return res.end();}
  const url = new URL(req.url,"http://localhost");
  if(url.pathname==="/healthz") return send(res,200,{ok:true});
  if(url.pathname==="/api/reviews" && req.method==="GET") return send(res,200,{reviews});
  if(url.pathname==="/api/reviews" && req.method==="POST"){
    try {
      const body=await readBody(req), name=String(body.name||"").trim(), text=String(body.text||"").trim(), rating=Number(body.rating);
      if(!name || name.length>60 || !Number.isInteger(rating) || rating<1 || rating>5 || text.length<10 || text.length>1000) return send(res,400,{error:"Please enter a name, choose 1–5 stars, and write 10–1000 characters."});
      const ip=String(req.headers["x-forwarded-for"]||req.socket.remoteAddress||"unknown").split(",")[0].trim(); const now=Date.now(); const recent=(reviewAttempts.get(ip)||[]).filter(t=>now-t<10*60*1000);
      if(recent.length>=5) return send(res,429,{error:"You have posted several reviews recently. Please try again later."});
      recent.push(now); reviewAttempts.set(ip,recent);
      const review={id:crypto.randomUUID(),name,rating,text,createdAt:new Date().toISOString()}; reviews.unshift(review); if(reviews.length>500)reviews.length=500;
      return send(res,201,{ok:true,reviews});
    } catch(e){return send(res,400,{error:"Could not read review."});}
  }
  if(url.pathname==="/api/orders" && req.method==="POST"){
    try {
      const body=await readBody(req), name=String(body.name||"").trim(), notes=String(body.notes||"").trim();
      if(!name || name.length>80 || notes.length>500 || !Array.isArray(body.items) || !body.items.length) return send(res,400,{error:"Please provide a name and at least one item."});
      const items=[]; let total=0;
      for(const item of body.items){
        const product=menu[item.id], qty=Number(item.quantity);
        if(!product || !Number.isInteger(qty) || qty<1 || qty>50) return send(res,400,{error:"An item or quantity is invalid."});
        const lineTotal=Math.round(product[1]*qty*100)/100; total+=lineTotal;
        items.push({id:item.id,name:product[0],quantity:qty,unitPrice:product[1],lineTotal});
      }
      const subtotal=Math.round(total*100)/100; const tax=Math.round(subtotal*6.5)/100; const order={id:crypto.randomUUID(),name,notes,items,subtotal,taxRate:0.065,tax,total:Math.round((subtotal+tax)*100)/100,status:"New",createdAt:new Date().toISOString()};
      orders.unshift(order);
      return send(res,201,{ok:true,orderId:order.id});
    } catch(e){return send(res,400,{error:"Could not read order."});}
  }
  if(url.pathname==="/api/orders"){
    if(!authorized(req)) return send(res,401,{error:"Staff password required."});
    if(req.method==="GET") return send(res,200,{orders});
  }
  const match=url.pathname.match(/^\/api\/orders\/([a-f0-9-]+)$/i);
  if(match && (req.method==="PATCH" || req.method==="DELETE")){
    if(!authorized(req)) return send(res,401,{error:"Staff password required."});
    const index=orders.findIndex(o=>o.id===match[1]);
    if(index<0) return send(res,404,{error:"Order not found."});
    if(req.method==="DELETE"){orders.splice(index,1);return send(res,200,{ok:true});}
    try {const body=await readBody(req);if(!["New","Preparing","Ready"].includes(body.status))return send(res,400,{error:"Invalid status."});orders[index].status=body.status;return send(res,200,{order:orders[index]});}
    catch(e){return send(res,400,{error:"Invalid request."});}
  }
  if(url.pathname==="/staff" || url.pathname==="/staff/"){
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
    return res.end(fs.readFileSync(path.join(__dirname,"dashboard.html")));
  }
  if(url.pathname==="/" || url.pathname==="/index.html"){
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
    return res.end(fs.readFileSync(path.join(__dirname,"index.html")));
  }
  send(res,404,{error:"Not found."});
});
server.listen(PORT,"0.0.0.0",()=>console.log("J.A. Lemonade order service listening on "+PORT));
