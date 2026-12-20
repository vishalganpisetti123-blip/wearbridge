Pod::Spec.new do |s|
  s.name           = 'WearBridgeApple'
  s.version        = '1.0.0'
  s.summary        = 'WearBridge iPhone integrations'
  s.description    = 'System accessory setup for WearBridge.'
  s.homepage       = 'https://github.com/vishalganpisetti123-blip/wearbridge'
  s.license        = { :type => 'MIT' }
  s.author         = 'WearBridge'
  s.source         = { :git => 'https://github.com/vishalganpisetti123-blip/wearbridge.git' }
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '*.swift'
  s.frameworks     = 'HealthKit'
  s.weak_frameworks = 'AccessorySetupKit'
end
