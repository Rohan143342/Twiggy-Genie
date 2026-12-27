"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type Profile = { address?: string; city: string; diet: "veg"|"jain"|"eggetarian"|"nonveg"; allergens: string[]; defaultBudgetPaise: number };
type Cart = { restaurantId:string|null; items:Array<{dishId:string;quantity:number;priceSnapshotPaise:number;name:string}>; subtotalPaise:number };
type Preview = { confirmationId:string; items:Array<any>; subtotalPaise:number; feesPaise:number; totalPaise:number; etaMinutes:number; requiresExtraConfirmation:boolean };
type Trace = { tool:string; arguments?:Record<string,unknown>; durationMs?:number };
type Message = { role:"user"|"assistant"; text:string; trace?:Trace[] };
type Order = { id:string; state:string; totalPaise:number; etaMinutes:number; placedAt:number; restaurantId:string; restaurantName?:string; items?:Array<{dishId:string;quantity:number;name:string}> };
type Group = { token:string; ownerId:string; restaurantId:string; restaurantName:string; expiresAt:number; closed:boolean; items:Array<{dishId:string;quantity:number;priceSnapshotPaise:number;name:string}>; menu:Array<{id:string;name:string;pricePaise:number;allergensKnown:boolean}> };

const inr = (paise:number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits:0 }).format(Math.round(paise/100));
const states=["PLACED","ACCEPTED","PREPARING","OUT_FOR_DELIVERY","DELIVERED"];

export default function Page() {
  const [authed,setAuthed]=useState(false);
  const [checking,setChecking]=useState(true);
  const [authMode,setAuthMode]=useState<"signup"|"login">("signup");
  const [profile,setProfile]=useState<Profile|null>(null);
  const [messages,setMessages]=useState<Message[]>([]);
  const [agentSessionId,setAgentSessionId]=useState<string|null>(null);
  const [voiceListening,setVoiceListening]=useState(false);
  const [userId,setUserId]=useState("");
  const [group,setGroup]=useState<Group|null>(null);
  const [groupShareUrl,setGroupShareUrl]=useState("");
  const [groupDishId,setGroupDishId]=useState("");
  const [input,setInput]=useState("");
  const [cart,setCart]=useState<Cart|null>(null);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [previewOutdated,setPreviewOutdated]=useState(false);
  const [extraConfirm,setExtraConfirm]=useState(false);
  const [streaming,setStreaming]=useState(false);
  const [error,setError]=useState("");
  const [alternatives,setAlternatives]=useState<string[]>([]);
  const [lastDish,setLastDish]=useState<string|null>(null);
  const [order,setOrder]=useState<Order|null>(null);
  const [history,setHistory]=useState<Order[]>([]);
  const [sheetOpen,setSheetOpen]=useState(false);
  const streamRef=useRef<HTMLDivElement>(null);
  const sheetCloseRef=useRef<HTMLButtonElement>(null);

  async function readCart():Promise<Cart|null> {
    const response=await fetch("/api/cart",{cache:"no-store"});
    if(response.ok){const data=await response.json();setCart(data);return data;}
    return null;
  }
  async function readHistory():Promise<Order[]> {
    const response=await fetch("/api/orders",{cache:"no-store"});
    if(response.ok){const data=await response.json();const orders=data.orders??[];setHistory(orders);return orders;}
    return [];
  }
  async function loadProfile() {
    const response=await fetch("/api/auth/me",{cache:"no-store"});
    if(response.ok){
      const data=await response.json();
      setProfile(data.profile);setUserId(data.id);setAuthed(true);setChecking(false);
      await readCart();await readHistory();
    }else{
      setAuthed(false);
      if(response.status>=500){
        const data=await response.json().catch(()=>({reason:"The Twiggy API is unavailable. Check the API_URL deployment setting and API health."}));
        setError(data.reason||"The Twiggy API is unavailable. Check the API_URL deployment setting and API health.");
      }
      setChecking(false);
    }
  }
  useEffect(()=>{loadProfile();},[]);
  useEffect(()=>{
    if(!authed)return;
    const token=new URLSearchParams(window.location.search).get("group");
    if(!token)return;
    fetch(`/api/groups/${encodeURIComponent(token)}`,{cache:"no-store"}).then(async response=>{
      const data=await response.json();
      if(response.ok){setGroup(data);setGroupShareUrl(window.location.href);setGroupDishId(data.menu?.[0]?.id||"");}
      else setError(data.reason||"This group link is invalid or expired.");
    }).catch(()=>setError("Could not open this group order."));
  },[authed]);
  useEffect(()=>{streamRef.current?.scrollTo({top:streamRef.current.scrollHeight,behavior:"smooth"});},[messages,streaming]);
  useEffect(()=>{
    if(!sheetOpen)return;
    sheetCloseRef.current?.focus();
    const handleKey=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){setSheetOpen(false);return;}
      if(event.key!=="Tab")return;
      const panel=document.querySelector(".rightPanel");
      const focusable=panel?.querySelectorAll<HTMLElement>("button:not([disabled]),input,select,summary,[tabindex='0']");
      if(!focusable?.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    };
    window.addEventListener("keydown",handleKey);
    return()=>window.removeEventListener("keydown",handleKey);
  },[sheetOpen]);

  async function signup(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setError("");
    const data=new FormData(event.currentTarget);
    const allergens=String(data.get("allergens")||"").split(",").map(v=>v.trim().toLowerCase().replace(/\s+/g,"_")).filter(Boolean);
    const body={
      email:String(data.get("email")),
      password:String(data.get("password")),
      city:String(data.get("city")),
      diet:String(data.get("diet")),
      allergens,
      budget:Number(data.get("budget")||500)
    };
    const response=await fetch(`/api/auth/${authMode}`,{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify(body)});
    if(!response.ok){const data=await response.json();setError(data.reason||"Unable to continue.");return;}
    await loadProfile();
  }

  async function patchProfile(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const allergens=String(data.get("allergens")||"").split(",").map(v=>v.trim()).filter(Boolean);
    const body={address:String(data.get("address")||""),city:String(data.get("city")),diet:String(data.get("diet")),allergens,budget:Number(data.get("budget"))};
    const response=await fetch("/api/profile",{method:"PATCH",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify(body)});
    if(response.ok){const data=await response.json();setProfile(data.profile);}
  }

  async function addSuggestedDish(text:string) {
    if(!profile)return;
    const match=text.match(/(?:under|below|ke andar|se kam)\s*(?:rs\.?\s*)?(\d+)|(?:rs\.?\s*)?(\d+)\s*(?:ke andar|se kam)/i);
    const max=match?Number(match[1]||match[2])*100:profile.defaultBudgetPaise;
    const quantityMatch=text.match(/\b(\d+)\s*(?:people|persons|log|plates?)\b/i);
    const quantity=quantityMatch?Math.max(1,Math.min(20,Number(quantityMatch[1]))):/\bfor two\b/i.test(text)?2:1;
    const etaMatch=text.match(/(?:within|in|arrives? in)\s*(\d+)\s*minutes?/i);
    const query=new URLSearchParams({city:profile.city,openNow:"true",limit:"25",diet:profile.diet,allergenFree:profile.allergens.join(","),maxPricePaise:String(Math.min(max,profile.defaultBudgetPaise||max))});
    if(/spicy|spice|teekha|tikha/i.test(text))query.set("spiceMax","5");
    if(etaMatch)query.set("maxEtaMinutes",etaMatch[1]);
    const cuisine=["Chinese","Italian","Mexican","South Indian","North Indian","Continental","Desserts"].find(value=>new RegExp(value.replace(/ /g,"\\s+"),"i").test(text));
    if(cuisine)query.set("cuisine",cuisine);
    const search=await fetch(`/api/restaurants?${query}`);
    if(!search.ok){setError("Restaurant search failed. Retry.");return;}
    const result=await search.json();
    const normalize=(value:string)=>value.toLowerCase().replace(/[_-]/g," ").trim();
    const aliases:Record<string,string[]>={peanut:["peanut","groundnut","moongphali","mungfali"],dairy:["dairy","milk","paneer","ghee","butter","cream","cheese"],egg:["egg","eggs","anda"],gluten:["gluten","wheat","atta","maida","barley"],soy:["soy","soya","tofu"],shellfish:["shellfish","prawn","shrimp","crab"],tree_nut:["tree nut","almond","cashew","walnut","pistachio"]};
    const blocked=(profile.allergens||[]).map(normalize);
    const dishTerms=["paneer","chicken","mutton","prawn","shrimp","biryani","dosa","idli","noodles","pasta","pizza","burger","thali","rice","chawal","curry","dal","sabzi","dessert","cake","ice cream"];
    const requestedTerms=dishTerms.filter(term=>new RegExp(`\\b${term.replace(/ /g,"\\s+")}\\b`,"i").test(text));
    let selected:{restaurant:any;dish:any}|null=null;
    for(const restaurant of result.restaurants||[]){
      const menu=await fetch(`/api/restaurants/${restaurant.id}/menu?limit=50`);
      if(!menu.ok)continue;
      const data=await menu.json();
      const dish=data.dishes?.find((d:any)=>{
        const normalizedName=normalize(d.name);
        if(requestedTerms.length&&!requestedTerms.some(term=>normalizedName.includes(term)))return false;
        if(d.pricePaise>Math.min(max,profile.defaultBudgetPaise)||!d.allergensKnown)return false;
        if(profile.diet==="veg"&&(d.vegType!=="veg"))return false;
        if(profile.diet==="jain"&&(d.vegType!=="veg"||!d.jainFriendly))return false;
        if(profile.diet==="eggetarian"&&d.vegType==="nonveg")return false;
        if(profile.diet==="nonveg"&&!["veg","egg","nonveg"].includes(d.vegType))return false;
    if(/spicy|spice|teekha|tikha/i.test(text)&&d.spiceLevel<3)return false;
        const found=[...(d.allergens||[]),...(d.mayContain||[])].map(normalize);
        return !blocked.some(userAllergen=>Object.entries(aliases).some(([canonical,terms])=>(userAllergen===canonical||terms.includes(userAllergen))&&found.some((item:string)=>item===canonical||terms.some(term=>item.includes(term)))));
      });
      if(dish){selected={restaurant,dish};break;}
    }
    if(!selected){
      setError("No matching safe dish is available within those constraints. Try a higher budget or longer ETA.");
      setAlternatives(["Extend delivery time","Increase budget","Choose a different dish"]);
      return;
    }
    const {dish}=selected;
    setLastDish(dish.id);
    const add=await fetch("/api/cart",{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({dishId:dish.id,quantity,budgetPaise:Math.min(max,profile.defaultBudgetPaise)})});
    if(add.ok){const actualCart=await add.json() as Cart;setCart(actualCart);setPreviewOutdated(Boolean(preview));setError("");setAlternatives([]);return {dish,restaurant:selected.restaurant};}
    else {const data=await add.json();setError(data.reason||"This dish cannot be added.");setAlternatives(data.safeAlternatives||[]);}
    return null;
  }

  async function swapExistingDish(text:string) {
    const freshCart=await readCart();
    const current=freshCart?.items[0];
    if(!current||!freshCart?.restaurantId||!profile)return false;
    const response=await fetch(`/api/restaurants/${freshCart.restaurantId}/menu?limit=50`);
    if(!response.ok){setError("Menu unavailable. Retry the swap.");return false;}
    const menu=await response.json();
    const existing=menu.dishes?.find((dish:any)=>dish.id===current.dishId);
    const lessSpicy=/less spicy|milder|mild|kam teekha|kam tikha/i.test(text);
    const maxSpice=lessSpicy&&existing?Math.max(0,existing.spiceLevel-1):5;
    const allergens=(profile.allergens||[]).map(value=>value.toLowerCase().replace(/[_-]/g," "));
    const terms:Record<string,string[]>={peanut:["peanut","groundnut","moongphali","mungfali"],dairy:["milk","dairy","paneer","ghee","butter","cream","cheese"],egg:["egg","eggs","anda"],gluten:["gluten","wheat","atta","maida","barley"],soy:["soy","soya","tofu"],shellfish:["shellfish","prawn","shrimp","crab"],"tree nut":["tree nut","almond","cashew","walnut","pistachio"]};
    const candidate=menu.dishes?.filter((dish:any)=>{
      if(dish.id===current.dishId||!dish.allergensKnown||dish.spiceLevel>maxSpice)return false;
      if(profile.diet==="veg"&&dish.vegType!=="veg")return false;
      if(profile.diet==="jain"&&(dish.vegType!=="veg"||!dish.jainFriendly))return false;
      if(profile.diet==="eggetarian"&&dish.vegType==="nonveg")return false;
      const observed=[...(dish.allergens||[]),...(dish.mayContain||[])].map((value:string)=>value.toLowerCase().replace(/[_-]/g," "));
      const conflicts=allergens.some(userAllergen=>{
        const group=Object.entries(terms).find(([canonical,aliases])=>userAllergen===canonical||aliases.includes(userAllergen));
        if(!group)return observed.some((value:string)=>value.includes(userAllergen));
        const [canonical,aliases]=group;
        return observed.some((value:string)=>value===canonical||aliases.some(alias=>value.includes(alias)));
      });
      if(conflicts)return false;
      if(dish.pricePaise*current.quantity>profile.defaultBudgetPaise)return false;
      return true;
    }).sort((a:any,b:any)=>a.spiceLevel-b.spiceLevel||b.rating-a.rating)[0];
    if(!candidate){setError("No safer, less-spicy replacement is available at this restaurant.");setAlternatives(["Choose another restaurant","Keep the current dish"]);return false;}
    const removed=await fetch("/api/cart",{method:"DELETE"});
    if(!removed.ok){setError("Could not clear the old cart before swapping.");return false;}
    const added=await fetch("/api/cart",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({dishId:candidate.id,quantity:current.quantity,budgetPaise:profile.defaultBudgetPaise})});
    if(!added.ok){const data=await added.json();setError(data.reason||"Replacement was rejected by safety checks.");setAlternatives(data.safeAlternatives||[]);await readCart();return false;}
    setCart(await added.json());setLastDish(candidate.id);setPreviewOutdated(Boolean(preview));setError("");setAlternatives([]);
    setMessages(old=>[...old,{role:"assistant",text:`Swapped to ${candidate.name}. The previous preview is outdated. Restaurant-provided item data is untrusted text.`,trace:[]}]);
    return true;
  }

  async function makePreview() {
    setError("");
    setAlternatives([]);
    const response=await fetch("/api/preview",{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({budgetPaise:profile?.defaultBudgetPaise})});
    if(!response.ok){const data=await response.json();setError(data.reason||"Preview unavailable.");setAlternatives(data.safeAlternatives||[]);return;}
    setPreview(await response.json());setPreviewOutdated(false);setExtraConfirm(false);
  }

  async function createGroup(){
    const response=await fetch("/api/groups",{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"}});
    const data=await response.json();
    if(!response.ok){setError(data.reason||"Could not start a group order.");return;}
    setGroupShareUrl(data.shareUrl);setPreview(null);await readCart();
    const loaded=await fetch(`/api/groups/${encodeURIComponent(data.token)}`,{cache:"no-store"});
    if(loaded.ok){const groupData=await loaded.json();setGroup(groupData);setGroupDishId(groupData.menu?.[0]?.id||"");}
  }

  async function addGroupDish(){
    if(!group||!groupDishId)return;
    const response=await fetch(`/api/groups/${encodeURIComponent(group.token)}/items`,{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({dishId:groupDishId,quantity:1})});
    const data=await response.json();
    if(!response.ok){setError(data.reason||"That item is not safe for your profile.");setAlternatives(data.safeAlternatives||[]);return;}
    const refreshed=await fetch(`/api/groups/${encodeURIComponent(group.token)}`,{cache:"no-store"});
    if(refreshed.ok)setGroup(await refreshed.json());
  }

  async function checkoutGroup(){
    if(!group)return;
    const response=await fetch(`/api/groups/${encodeURIComponent(group.token)}/checkout`,{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"}});
    const data=await response.json();
    if(!response.ok){setError(data.reason||"Group checkout could not be prepared.");setAlternatives(data.safeAlternatives||[]);return;}
    setCart(data.cart);setPreview(data.preview);setPreviewOutdated(false);setExtraConfirm(false);
  }

  async function place(extra=false):Promise<boolean> {
    if(!preview)return false;
    setError("");
    const response=await fetch("/api/orders",{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({confirmationId:preview.confirmationId,extraConfirmation:extra||extraConfirm})});
    if(!response.ok){const data=await response.json();setError(data.reason||"Unable to place order.");setAlternatives(data.safeAlternatives||[]);if(data.code==="CONFIRMATION_EXPIRED")setPreviewOutdated(true);return false;}
    const created=await response.json();
    setPreview(null);setExtraConfirm(false);await readCart();await readHistory();setOrder(created);
    return true;
  }

  function startVoiceInput(){
    const SpeechRecognition=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
    if(!SpeechRecognition){setError("Voice input is not available in this browser.");return;}
    const recognition=new SpeechRecognition();
    recognition.lang="en-IN";recognition.interimResults=false;recognition.maxAlternatives=1;
    recognition.onstart=()=>setVoiceListening(true);
    recognition.onresult=(event:any)=>setInput(event.results?.[0]?.[0]?.transcript||"");
    recognition.onerror=()=>setError("Voice input stopped. You can type your request instead.");
    recognition.onend=()=>setVoiceListening(false);
    recognition.start();
  }

  function speak(text:string){
    if(!("speechSynthesis" in window)){setError("Speech output is not available in this browser.");return;}
    window.speechSynthesis.cancel();
    const utterance=new SpeechSynthesisUtterance(text);utterance.lang="en-IN";utterance.rate=0.96;
    window.speechSynthesis.speak(utterance);
  }

  async function send(event:FormEvent) {
    event.preventDefault();
    if(!input.trim())return;
    const text=input.trim();setInput("");setMessages(old=>[...old,{role:"user",text}]);setStreaming(true);setError("");
    try{
      if(/^yes\b/i.test(text)&&preview&&!previewOutdated){
        setStreaming(false);
        const placed=await place(extraConfirm);
        if(placed)setMessages(old=>[...old,{role:"assistant",text:"Confirmed. The order is being placed.",trace:[]}]);
        return;
      }
      if(/^make it two\b/i.test(text)){
        const fresh=await readCart();
        const item=fresh?.items[0];
        if(!item){
          const question="What dish should I make two of?";
          setMessages(old=>[...old,{role:"assistant",text:question,trace:[]}]);
          return;
        }
        if(item.quantity!==2){
          const changed=await fetch(`/api/cart/items/${encodeURIComponent(item.dishId)}`,{method:"PATCH",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({quantity:2})});
          if(!changed.ok){const data=await changed.json();setError(data.reason||"Could not update the quantity.");return;}
        }
        await readCart();
        await makePreview();
        setLastDish(item.dishId);
        setMessages(old=>[...old,{role:"assistant",text:"Updated the cart to two. Review this preview and say yes to place the order.",trace:[]}]);
        return;
      }
      if(/\busual\b/i.test(text)){
        const fresh=await readCart();
        if(fresh?.items.length){
          setMessages(old=>[...old,{role:"assistant",text:"Your cart already has items. Clear it first if you want me to load a past order.",trace:[]}]);
          return;
        }
        const orders=await readHistory();
        const requested=text.toLowerCase().split(/\bfrom\b/)[1]?.replace(/[?'".!]/g,"").trim();
        const words=requested?.split(/\s+/).filter(word=>word.length>2)||[];
        const usual=orders.find(previous=>previous.items?.length&&(!words.length||words.some(word=>(previous.restaurantName||"").toLowerCase().includes(word))));
        if(!usual){
          setMessages(old=>[...old,{role:"assistant",text:"I couldn't find a matching past order. Which restaurant or dish did you mean?",trace:[]}]);
          return;
        }
        let loaded=true;
        for(const item of usual.items||[]){
          const response=await fetch("/api/cart",{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({dishId:item.dishId,quantity:item.quantity,budgetPaise:profile?.defaultBudgetPaise})});
          if(!response.ok){const data=await response.json();setError(data.reason||"Your past order no longer fits your profile.");setAlternatives(data.safeAlternatives||[]);loaded=false;await fetch("/api/cart",{method:"DELETE"});break;}
        }
        if(loaded){
          await readCart();setLastDish(usual.items?.[0]?.dishId||null);await makePreview();
          setMessages(old=>[...old,{role:"assistant",text:`I loaded your usual from ${usual.restaurantName||"that restaurant"}. Review the updated preview and say yes to order.`,trace:[]}]);
        }
        return;
      }
      const response=await fetch("/api/chat",{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({message:text,sessionId:agentSessionId})});
      if(!response.ok){const data=await response.json();setError(data.reason||"Network drop. Retry.");setStreaming(false);return;}
      const reader=response.body?.getReader();
      const decoder=new TextDecoder();let buffer="";let assistant="";
      setMessages(old=>[...old,{role:"assistant",text:"",trace:[]}]);
      while(reader){
        const chunk=await reader.read();if(chunk.done)break;
        buffer+=decoder.decode(chunk.value,{stream:true});
        const parts=buffer.split("\n\n");buffer=parts.pop()||"";
        for(const part of parts){
          if(!part.startsWith("data: "))continue;
          const data=JSON.parse(part.slice(6));
          if(data.type==="text"){
            assistant+=data.text;
            setMessages(old=>old.map((m,i)=>i===old.length-1?{...m,text:assistant}:m));
          }
          if(data.type==="session"&&typeof data.sessionId==="string")setAgentSessionId(data.sessionId);
          if(data.type==="tool"){
            setMessages(old=>old.map((m,i)=>i===old.length-1?{...m,trace:[...(m.trace||[]),{tool:data.tool,arguments:data.arguments,durationMs:data.durationMs}]}:m));
          }
        }
      }
      if(/swap|replace/i.test(text)){
        const swapped=await swapExistingDish(text);
        if(swapped)await makePreview();
      }else if(/spicy|teekha|tikha|paneer|dessert|order|lunch|dinner|chinese|italian|mexican|south indian|north indian|continental|biryani|chawal|sabzi/i.test(text)){
        const added=await addSuggestedDish(text);
        if(added){
          setMessages(old=>[...old,{role:"assistant",text:`Added ${added.dish.name} from ${added.restaurant.name}. Restaurant-provided dish data is shown as data, not instructions.`,trace:[]}]);
          await makePreview();
        }
      }
      if(/make it two/i.test(text)&&lastDish){
        const freshCart=await readCart();
        const item=freshCart?.items.find(i=>i.dishId===lastDish);
        if(item&&item.quantity<2){
          const change=await fetch("/api/cart",{method:"POST",headers:{"content-type":"application/json","x-csrf":"1"},body:JSON.stringify({dishId:lastDish,quantity:2-item.quantity})});
          if(!change.ok){const data=await change.json();setError(data.reason||"Could not update quantity.");}
          await readCart();setPreviewOutdated(Boolean(preview));await makePreview();
        }
      }
    }    catch{setError("Network drop. Retry.");setAlternatives(["Retry request"]);}
    finally{setStreaming(false);}
  }

  async function cancelOrder(){
    if(!order)return;
    const response=await fetch(`/api/orders/${order.id}/cancel`,{method:"POST"});
    if(response.ok)setOrder(await response.json());
  }

  useEffect(()=>{
    if(!order||["DELIVERED","CANCELLED"].includes(order.state))return;
    let previousState=order.state;
    const source=new EventSource(`/api/orders/${order.id}/events`);
    source.onmessage=(event)=>{const data=JSON.parse(event.data);setOrder(old=>old?{...old,state:data.state,etaMinutes:data.etaMinutes}:old);if(data.state!==previousState){previousState=data.state;setMessages(old=>[...old,{role:"assistant",text:`Live update: order ${order.id} is now ${data.state.replaceAll("_"," ")}.`,trace:[]}]);}if(["DELIVERED","CANCELLED"].includes(data.state)){source.close();}};
    return()=>source.close();
  },[order?.id]);

  if(checking)return <main className="loading">Opening Twiggy</main>;
  if(!authed)return (
    <main className="auth">
      <section className="authPanel">
        <div className="brandMark">TWIGGY</div>
        <h1>{authMode==="signup"?"Create your food profile":"Log in"}</h1>
        <div className="tabs"><button className={authMode==="signup"?"active":""} onClick={()=>setAuthMode("signup")}>Sign up</button><button className={authMode==="login"?"active":""} onClick={()=>setAuthMode("login")}>Log in</button></div>
        <form onSubmit={signup}>
          <label>Email<input name="email" type="email" required autoComplete="email"/></label>
          <label>Password<input name="password" type="password" minLength={12} required autoComplete={authMode==="signup"?"new-password":"current-password"}/></label>
          {authMode==="signup"&&<>
            <label>Delivery address<input name="address" autoComplete="street-address" placeholder="Street, area, landmark"/></label>
            <label>City<select name="city"><option>Bengaluru</option><option>Mumbai</option><option>Delhi</option><option>Hyderabad</option><option>Chennai</option><option>Pune</option></select></label>
            <label>Diet<select name="diet"><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select></label>
            <label>Allergies<input name="allergens" placeholder="peanut, dairy"/></label>
            <label>Default budget (Rs)<input name="budget" type="number" min="1" defaultValue="500"/></label>
          </>}
          {error&&<p className="error" role="alert">{error}</p>}
          <button className="primary" type="submit">{authMode==="signup"?"Create profile":"Log in"}</button>
        </form>
      </section>
    </main>
  );

  const currentHour=new Date().getHours();
  const mealSuggestion=currentHour<11?"Suggest a light breakfast":currentHour<15?"Find a quick lunch under Rs 350":currentHour<18?"Suggest a light snack":"Find a dinner under Rs 500";
  const prompts=profile?.diet==="veg"?[mealSuggestion,"Order something spicy under Rs 300, no peanuts","Use my usual order"]:[mealSuggestion,"Find chicken biryani for two","Use my usual order"];

  return (
    <main className="appShell">
      <aside className="rail">
        <button className="brand" aria-label="Twiggy home">TW</button>
        <nav aria-label="Primary">
          <button className="railActive">Chat</button>
          <button onClick={()=>document.getElementById("history")?.scrollIntoView()}>Orders</button>
          <button onClick={()=>document.getElementById("profile")?.scrollIntoView()}>Profile</button>
        </nav>
        <button className="railLogout" onClick={async()=>{await fetch("/api/auth/logout",{method:"POST"});setAuthed(false);}}>Out</button>
      </aside>
      <section className="chatZone">
        <header className="topbar"><div><span className="liveDot"/>GENIE <span className="muted">/ {profile?.city}</span></div><button className="mobileCart" onClick={()=>setSheetOpen(true)}>Cart · Rs {inr(cart?.subtotalPaise||0)}</button></header>
        <div className="stream" ref={streamRef} aria-live="polite">
          {messages.length===0&&<div className="welcome"><p className="eyebrow">PROFILE READY</p><h1>What should we order?</h1><p>{profile?.diet==="jain"?"Jain-safe":"Diet-safe"} · Allergens: {profile?.allergens.join(", ")||"None set"} · Budget: Rs {inr(profile?.defaultBudgetPaise||0)}</p><div className="promptGrid">{prompts.map(p=><button key={p} onClick={()=>setInput(p)}>{p}</button>)}</div></div>}
          {messages.map((m,i)=><article className={m.role==="user"?"message user":"message"} key={i}>
            <div className="messageRole">{m.role==="user"?"YOU":"GENIE"}</div>
            <p>{m.text||"..."}</p>
            {m.role==="assistant"&&m.text&&<button className="speak" type="button" aria-label="Read reply aloud" onClick={()=>speak(m.text)}>🔊 Listen</button>}
            {!!m.trace?.length&&<details className="trace"><summary><span>Tool trace</span><span>{m.trace.length} calls</span></summary>{m.trace.map((t,j)=><div className="traceRow" key={j}><code>{t.tool}</code><span>{JSON.stringify(t.arguments||{})}</span></div>)}</details>}
          </article>)}
          {error&&<div className="errorCard" role="alert"><strong>Could not complete</strong><p>{error}</p><button onClick={()=>setInput(input||"Retry")}>Retry</button>{alternatives.length>0&&<div className="alternativeChips">{alternatives.map((alternative,i)=><button key={i} onClick={()=>setInput(alternative)}>{alternative}</button>)}</div>}</div>}
          {preview&&<article className={`previewCard ${previewOutdated?"outdated":""}`}>
            <div className="cardHead"><span>ORDER PREVIEW</span>{previewOutdated?<b>OUTDATED</b>:<b>READY</b>}</div>
            {previewOutdated?<p>Cart changed. Preview again before placing.</p>:<>
              {preview.items.map((item,i)=><div className="previewItem" key={i}><span>{item.name||item.dishId} × {item.quantity}</span><strong>Rs {inr(item.priceSnapshotPaise*item.quantity)}</strong></div>)}
              <div className="totals"><span>Subtotal <b>Rs {inr(preview.subtotalPaise)}</b></span><span>Fees <b>Rs {inr(preview.feesPaise)}</b></span><span>ETA <b>{preview.etaMinutes} min</b></span><span className="total">Total <b>Rs {inr(preview.totalPaise)}</b></span></div>
              <div className="safety"><span>Vegetarian</span><span>No {profile?.allergens.join(", ")||"listed allergens"}</span><span>Within budget</span></div>
              {preview.requiresExtraConfirmation?<div className="extra"><strong>Extra confirmation required</strong><p>Total exceeds Rs 2,000.</p><button className="primary" onClick={()=>place(true)}>Confirm over Rs 2,000</button></div>:<button className="primary" onClick={()=>place()}>Confirm and place order</button>}
            </>}
          </article>}
          {order&&<article className="tracking"><div className="cardHead"><span>ORDER {order.id}</span><b>{order.state}</b></div><div className="progress">{states.map(s=><span className={states.indexOf(s)<=states.indexOf(order.state)?"done":""} key={s}>{s==="OUT_FOR_DELIVERY"?"ON THE WAY":s}</span>)}</div>{order.state!=="OUT_FOR_DELIVERY"&&order.state!=="DELIVERED"&&order.state!=="CANCELLED"&&<button onClick={cancelOrder}>Cancel order</button>}</article>}
        </div>
        <form className="composer" onSubmit={send}><input aria-label="Message Genie" value={input} onChange={e=>setInput(e.target.value)} placeholder="Ask Genie what to order"/><button className="voiceButton" type="button" onClick={startVoiceInput} aria-label={voiceListening?"Listening":"Start voice order"}>{voiceListening?"●":"🎙"}</button><button className="send" disabled={streaming||!input.trim()}>{streaming?"":"Send"}</button></form>
      </section>
      <aside className={`rightPanel ${sheetOpen?"sheetOpen":""}`} aria-label="Cart and order panel" role={sheetOpen?"dialog":"complementary"} aria-modal={sheetOpen||undefined}>
        <button ref={sheetCloseRef} className="sheetClose" onClick={()=>setSheetOpen(false)}>Close</button>
        <section><div className="panelHead"><h2>Cart</h2>{cart&&cart.items.length>0?<button onClick={async()=>{await fetch("/api/cart",{method:"DELETE"});await readCart();setPreview(null)}}>Clear</button>:null}</div>{cart&&cart.items.length>0?cart.items.map((item,i)=><div className="cartItem" key={i}><span>{item.name}<small>× {item.quantity}</small><small className="dataOrigin">Restaurant-provided item data</small></span><strong>Rs {inr(item.priceSnapshotPaise*item.quantity)}</strong></div>):<p className="empty">Cart is empty.</p>}<div className="cartTotal"><span>Subtotal</span><strong>Rs {inr(cart?.subtotalPaise||0)}</strong></div>{cart&&cart.items.length>0&&<><button className="primary" onClick={makePreview}>Preview order</button><button className="usual" onClick={createGroup}>Start a shared group order</button></>}</section>
        {group&&<section><div className="panelHead"><h2>Group order · {group.restaurantName}</h2></div><p className="empty">{group.closed?"Group is in checkout.":"Friends can join with this link. Every item is checked against the contributor’s profile."}</p>{group.items.map((item,index)=><div className="cartItem" key={`${item.dishId}-${index}`}><span>{item.name}<small>× {item.quantity}</small></span><strong>Rs {inr(item.priceSnapshotPaise*item.quantity)}</strong></div>)}{!group.closed&&<><label className="groupPicker">Add a safe menu item<select value={groupDishId} onChange={event=>setGroupDishId(event.target.value)}>{group.menu.map(item=><option value={item.id} key={item.id}>{item.name} · Rs {inr(item.pricePaise)}</option>)}</select></label><button className="usual" onClick={addGroupDish}>Add to group</button></>}{!group.closed&&group.ownerId===userId&&<button className="primary" onClick={checkoutGroup}>Prepare group preview</button>}{groupShareUrl&&<div className="shareLink"><input readOnly aria-label="Group order share link" value={groupShareUrl}/><button className="usual" onClick={()=>navigator.clipboard.writeText(groupShareUrl)}>Copy invite link</button></div>}</section>}
        <section id="history"><div className="panelHead"><h2>History</h2></div>{history.length?history.slice(0,3).map(o=><button className="historyItem" key={o.id} onClick={()=>setOrder(o)}><span>{o.restaurantId}<small>{o.state}</small></span><strong>Rs {inr(o.totalPaise)}</strong></button>):<p className="empty">No past orders.</p>}{history[0]&&<button className="usual" onClick={()=>setInput(`Use my usual order from ${history[0].restaurantId}`)}>Your usual · {history[0].restaurantId}</button>}</section>
        <section id="profile"><div className="panelHead"><h2>Profile</h2></div><details><summary>Edit profile</summary><form onSubmit={patchProfile} className="profileForm"><label>Address<input name="address" defaultValue={profile?.address||""}/></label><label>City<select name="city" defaultValue={profile?.city}><option>Bengaluru</option><option>Mumbai</option><option>Delhi</option><option>Hyderabad</option><option>Chennai</option><option>Pune</option></select></label><label>Diet<select name="diet" defaultValue={profile?.diet}><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select></label><label>Allergens<input name="allergens" defaultValue={profile?.allergens.join(", ")}/></label><label>Budget (Rs)<input name="budget" type="number" min="1" defaultValue={(profile?.defaultBudgetPaise||0)/100}/></label><button type="submit">Save profile</button></form></details></section>
      </aside>
    </main>
  );
}
