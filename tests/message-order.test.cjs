const {test}=require('node:test');
const assert=require('node:assert/strict');
const scope=require('./localization-context.cjs').createContext({});
const message=(id,date,received,refs=[])=>({messageId:id,dateInSeconds:date,numReferences:refs.length,getStringReference:i=>'<'+refs[i]+'>',
  getUint32Property:key=>key==='dateReceived'?received:0});
const order=(...list)=>scope.gmailMessageOrder(list).map(item=>item.messageId).join('');

// Both conversations were compared with Gmail's own order.
test('messages follow their arrival, not the dates their senders wrote',()=>{
  assert.equal(order(message('L',4,40,['I']),message('K',2,30,['I']),message('I',1,10),message('J',9,20,['I'])),'IJKL');
});
test('a reply never comes before the message it answers, even when that arrives later',()=>{
  assert.equal(order(message('M',1,10),message('N',9,20,['M','O']),message('O',5,30,['M'])),'MON');
  const chain=['G','H','I','J','K','L'],all=chain.map((id,i)=>message(id,i,id==='K'?99:i+1,chain.slice(0,i)));
  assert.equal(order(...all.reverse()),'GHIJKL');
  assert.equal(order(message('B',1,20,['A','missing']),message('A',1,30)),'AB','the nearest known ancestor counts');
});
test('incomplete, repeated and circular messages are all kept',()=>{
  assert.equal(order(message('A',1,10,['B']),message('B',1,20,['A'])),'AB');
  assert.equal(order(message('A',1,10,['A'])),'A');
  const copy=message('A',1,10),bare={dateInSeconds:5},broken={messageId:'X',date:7000000,numReferences:1,getStringReference(){throw Error('gone');},getUint32Property(){throw Error('gone');}};
  assert.equal(scope.gmailMessageOrder([broken,bare,copy,message('A',1,10),null]).length,4);
  assert.equal(scope.messageArrival(broken),7);
  assert.equal(scope.messageArrival(message('A',8,0)),8,'sent messages have no received time');
  const long=Array.from({length:3000},(_,i)=>message('m'+i,i,3000-i,i?['m'+(i-1)]:[])),start=performance.now();
  assert.equal(scope.gmailMessageOrder(long.reverse())[2999].messageId,'m2999');assert.ok(performance.now()-start<500);
});
