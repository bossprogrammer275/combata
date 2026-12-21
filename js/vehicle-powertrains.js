// Independent vehicle powertrain models. Rapier owns chassis/contact solving;
// each vehicle supplies a different motor/engine and gearbox response.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function createPowertrainState(tune = {}) {
  const p = tune.powertrain || {};
  return {
    gear: 1,
    driveMode: p.defaultDriveMode || 'beast',
    rpm: p.idleRpm || 850,
    shiftTimer: 0,
    shiftDirection: null,
    shiftEvent: 0,
    motorRpm: 0,
    throttle: 0,
    engineLoad: 0,
    boost: 0,
    regenLevel: 0,
    driveDemand: 0,
    revLimiter: false,
  };
}
function sampleCurve(curve, rpm, fallback) {
  if (!Array.isArray(curve) || !curve.length) return fallback;
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i=1;i<curve.length;i++) {
    const a=curve[i-1], b=curve[i];
    if (rpm<=b[0]) { const t=clamp((rpm-a[0])/Math.max(1,b[0]-a[0]),0,1); return a[1]+(b[1]-a[1])*t; }
  }
  return curve[curve.length-1][1];
}
function stepElectric(state,spec,tune,throttle,speed,dt) {
  const radius=Math.max(.2,spec.wheelRadius||.43);
  const finalDrive=spec.finalDrive||9;
  const speedAbs=Math.abs(speed);
  const rpm=speedAbs/radius*finalDrive*60/(Math.PI*2);
  const mode=spec.modes?.[state.driveMode] || spec.modes?.[spec.defaultDriveMode] || null;
  const modePowerKw=mode?.peakPowerKw || spec.peakPowerKw || 420;
  const modeDriveForce=mode?.maxDriveForceN || spec.maxDriveForceN || 33500;
  const torque=sampleCurve(spec.torqueCurve,rpm,spec.maxMotorTorque||1400);
  const efficiency=clamp(spec.drivetrainEfficiency??0.92,0.5,1);
  const mass=Math.max(600,tune.mass||1500);
  const motorForce=torque*finalDrive*efficiency/radius;
  const powerForce=modePowerKw*1000*efficiency/Math.max(3,speedAbs);
  const driveForceLimit=modeDriveForce||motorForce;
  const pedal=clamp(Math.max(0,throttle),0,1);
  // Preserve the Cybertruck prototype's dead-band and progressive pedal curve.
  const drivePedal=pedal>.06?Math.pow((pedal-.06)/.94,1.3):0;
  const regenPedal=pedal<.06?1-pedal/.06:0;
  let driveForce=drivePedal*Math.min(driveForceLimit,powerForce);
  if(speedAbs*3.6>(spec.driveCutKmh??Infinity))driveForce=0;
  const regenForce=regenPedal
    *Math.min(spec.maxRegenForceN||9000,(spec.maxRegenPowerKw||110)*1000/Math.max(speedAbs,3))
    *Math.min(1,speedAbs/1.5);

  state.motorRpm+=(rpm-state.motorRpm)*(1-Math.exp(-10*dt));
  state.rpm=state.motorRpm;
  state.gear=1;
  state.shiftTimer=0;
  state.shiftDirection=null;
  state.throttle=throttle;
  state.engineLoad=drivePedal;
  let driveAcceleration=0;
  let brakeAcceleration=0;
  if(throttle>.01){
    if(speed<-.8)brakeAcceleration=(tune.brakeAcceleration||12)*throttle;
    else driveAcceleration=driveForce*.93/mass;
  } else if(throttle<-.01){
    if(speed>.8){
      brakeAcceleration=(spec.brakeForceN||16000)*Math.abs(throttle)/mass
        +regenForce/mass;
    } else driveAcceleration=-(tune.reverseAcceleration||5)*Math.abs(throttle);
  } else if(speed>.2){
    brakeAcceleration=regenForce/mass;
  }

  state.regenLevel=regenForce/Math.max(1,driveForceLimit);
  state.driveDemand=driveForce/Math.max(1,driveForceLimit);
  state.revLimiter=false;
  return {
    driveAcceleration,brakeAcceleration,maxForward:tune.maxSpeed||40,
    gear:'D',gearNumber:1,rpm:state.rpm,motorRpm:state.motorRpm,
    engineLoad:state.engineLoad,driveDemand:state.driveDemand,
    regenLevel:state.regenLevel,boost:0,
    shiftTimer:0,shiftDirection:null,revLimiter:false,
    driveMode:state.driveMode,
    powertrainType:'electric-single-speed'
  };
}
function stepCombustion(state,spec,tune,throttle,speed,dt) {
  const gears=spec.gearRatios||[3.1,2.1,1.45,1.05,.82,.68], radius=Math.max(.2,spec.wheelRadius||.34);
  const finalDrive=spec.finalDrive||3.5,idle=spec.idleRpm||850,redline=spec.redline||8500;
  const index=clamp((state.gear||1)-1,0,gears.length-1),ratio=gears[index];
  const wheelRpm=Math.abs(speed)/radius*60/(Math.PI*2),coupled=wheelRpm*ratio*finalDrive;
  // Allow clutch slip in first gear. A rigid coupling at rest traps the
  // engine below its torque band and prevents a turbo from building boost.
  const launch = index === 0 && speed >= -.8
    ? idle + ((spec.launchRpm ?? idle) - idle) * Math.max(0, throttle)
    : idle;
  state.rpm+=(Math.max(launch,coupled)-state.rpm)*(1-Math.exp(-14*dt));
  state.shiftTimer=Math.max(0,state.shiftTimer-dt);
  if(state.shiftTimer<=0)state.shiftDirection=null;
  const upshiftRpm=Number.isFinite(spec.upshiftRpmLowLoad)
    ? spec.upshiftRpmLowLoad
      + Math.max(0,throttle)*( (spec.upshiftRpmFullLoad||spec.upshiftRpmLowLoad) - spec.upshiftRpmLowLoad )
    : (spec.upshiftRpm||redline*.94);
  const downshiftRpm=throttle>0.85
    ? (spec.downshiftRpmHighLoad||spec.downshiftRpm||2500)
    : (throttle<-.05
      ? (spec.downshiftRpmBraking||spec.downshiftRpmLowLoad||spec.downshiftRpm||2500)
      : (spec.downshiftRpmLowLoad||spec.downshiftRpm||2500));
  const upshiftThrottle=spec.upshiftThrottleThreshold??0.08;
  if(throttle>upshiftThrottle&&state.shiftTimer<=0&&state.rpm>upshiftRpm&&state.gear<gears.length){
    state.gear++;
    state.shiftTimer=spec.shiftTime||.16;
    state.shiftDirection='up';
    state.shiftEvent++;
  } else if(state.shiftTimer<=0&&state.gear>1&&state.rpm<downshiftRpm&&speed>4){
    state.gear--;
    state.shiftTimer=(spec.shiftTime||.16)*1.15;
    state.shiftDirection='down';
    state.shiftEvent++;
  }
  const active=clamp(state.gear-1,0,gears.length-1),activeRatio=gears[active];
  const turbo=spec.turboBoost||null;
  const turboThrottle=state.shiftTimer>0?0:Math.max(0,throttle);
  if(turbo){
    const spoolStart=turbo.spoolStartRpm||1400;
    const fullSpool=turbo.fullSpoolRpm||4000;
    const boostTarget=turboThrottle*clamp((state.rpm-spoolStart)/Math.max(1,fullSpool-spoolStart),0,1);
    const spoolRate=boostTarget>state.boost
      ? (turbo.spoolUpBase||0.8)+state.rpm/5000
      : (turbo.spoolDownRate||3.2);
    state.boost+=(boostTarget-state.boost)*Math.min(1,dt*spoolRate);
  } else state.boost=0;
  let torque;
  if(turbo?.torqueModel==='chiron-w16'){
    // Exact W16 torque envelope from the authored Chiron simulator:
    // 1,600 Nm plateau from 2,200 rpm, tapering after 6,200 rpm.
    const r=Math.max(state.rpm,1500);
    torque=1600*Math.min(1,r/2200)*(r>6200?Math.max(0.3,1-(r-6200)/1500):1);
  } else if(spec.torqueModel==='gallardo-v10'){
    // Exact naturally aspirated V10 torque curve used by the Gallardo prototype.
    const r=Math.max(state.rpm,1200);
    torque=540*(0.62+0.38*Math.min(1,r/6500))
      *(r>6500?1-(r-6500)/1500*0.12:1);
  } else {
    torque=sampleCurve(spec.torqueCurve,clamp(state.rpm,idle,redline),spec.peakTorqueNm||500);
  }
  if(turbo)torque*=0.4+0.6*state.boost;
  const force=torque*activeRatio*finalDrive*(spec.drivetrainEfficiency||.88)/radius;
  const rawAccel=force/Math.max(1,tune.mass||1500);
  const fade=clamp(1-Math.max(0,speed)/Math.max(1,tune.maxSpeed||50)*.08,.88,1);
  const shiftCut=state.shiftTimer>0
    ? (state.shiftDirection==='down'
      ? (spec.downshiftTorqueRetention??(spec.shiftTorqueRetention||.16))
      : (spec.shiftTorqueRetention||.16))
    : 1;
  state.throttle=throttle;
  state.engineLoad=Math.abs(throttle)*shiftCut;
  state.revLimiter=throttle>0.4&&state.rpm>=redline-30;
  let driveAcceleration=0,brakeAcceleration=0;
  if(throttle>.01){
    if(speed<-.8)brakeAcceleration=(tune.brakeAcceleration||12)*throttle;
    else driveAcceleration=Math.min(spec.maxAcceleration||14,rawAccel)*throttle*fade*shiftCut;
  } else if(throttle<-.01){
    if(speed>.8)brakeAcceleration=(tune.brakeAcceleration||12)*Math.abs(throttle);
    else driveAcceleration=-(tune.reverseAcceleration||4.5)*Math.abs(throttle);
  }
  state.driveDemand=clamp(driveAcceleration/Math.max(1,spec.maxAcceleration||14),0,1);
  state.regenLevel=0;
  return {
    driveAcceleration,brakeAcceleration,maxForward:tune.maxSpeed||40,
    gear:String(state.gear),gearNumber:state.gear,rpm:state.rpm,
    engineLoad:state.engineLoad,driveDemand:state.driveDemand,regenLevel:0,
    boost:state.boost,shiftTimer:state.shiftTimer,shiftDirection:state.shiftDirection,
    revLimiter:state.revLimiter,powertrainType:spec.type||'combustion-dct'
  };
}
export function stepVehiclePowertrain(state,tune,throttle,forwardSpeed,dt,surfaceSpeedMultiplier=1) {
  const spec=tune.powertrain||{},t=clamp(Number(throttle)||0,-1,1),speed=Number(forwardSpeed)||0,step=clamp(Number(dt)||1/60,0,1/30);
  let result;
  if(spec.type==='ev')result=stepElectric(state,spec,tune,t,speed,step);
  else if(spec.type==='dct'||spec.type==='automatic')result=stepCombustion(state,spec,tune,t,speed,step);
  else {
    const max=tune.maxSpeed||40,fade=clamp(1-Math.max(0,speed)/max*.72,.18,1);
    result={driveAcceleration:t>0?(tune.engineAcceleration||8)*t*fade:(t<0&&speed<=.8?-(tune.reverseAcceleration||4)*Math.abs(t):0),
      brakeAcceleration:(t<0&&speed>.8)?(tune.brakeAcceleration||11)*Math.abs(t):(t>0&&speed<-.8?(tune.brakeAcceleration||11)*t:0),
      maxForward:max,gear:'—',rpm:0,engineLoad:Math.abs(t),powertrainType:'legacy'};
  }
  result.maxForward*=clamp(surfaceSpeedMultiplier,.35,1.05);
  // W is a pedal request. Build torque over simulation time, release it
  // immediately on braking, and taper drive as the governor takes over.
  if (tune.road) {
    if (Number(tune.limit)>=30) result.maxForward=Math.min(result.maxForward, Number(tune.limit)/3.6);
    const factor = tune.mode === 'Comfort' ? .66 : tune.mode === 'Sport' ? 1.35 : 1;
    const target = Math.sign(result.driveAcceleration);
    const response = tune.road.response / factor;
    state.pedal = target ? 1 - (1 - (state.direction === target ? state.pedal : 0)) * Math.exp(-step / response) : 0;
    state.direction = target;
    const ceiling = target < 0 ? tune.maxReverseSpeed : result.maxForward;
    const cap = target < 0 ? tune.reverseAcceleration : tune.road.acceleration * factor;
    const headroom = clamp((ceiling - speed*target) / (target < 0 ? 1 : 3),0,1);
    result.driveAcceleration = target * Math.min(Math.abs(result.driveAcceleration), cap) * state.pedal * headroom;
    result.driveDemand = state.driveDemand = Math.abs(result.driveAcceleration) / Math.max(.1,cap);
  }
  return result;
}
